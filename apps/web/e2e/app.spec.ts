import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const CANDIDATE_EMAIL = process.env.E2E_CANDIDATE_EMAIL ?? "candidate@demo.local";
const CANDIDATE_PASSWORD = process.env.E2E_CANDIDATE_PASSWORD ?? "CandidateDemo!2345";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@demo.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "AdminDemo!2345";

async function assertNoSeriousA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === "serious" || violation.impact === "critical"
  );
  const formatted = serious
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.help}\n  ${violation.nodes
          .map((node) => node.target.join(" "))
          .join("\n  ")}`
    )
    .join("\n\n");
  expect(serious, formatted).toEqual([]);
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/Password/).fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Signed in." })).toBeVisible();
}

test.describe("accessible application shell", () => {
  test("landing page has a skip link, labelled navigation, and no serious axe violations", async ({
    page
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "AI Autonomous Interviewer" })
    ).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Skip to main content" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();

    const horizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(horizontalOverflow).toBeLessThanOrEqual(1);
    await assertNoSeriousA11yViolations(page);
  });

  test("mobile layout remains usable and accessible", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "AI Autonomous Interviewer" })
    ).toBeVisible();
    const horizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(horizontalOverflow).toBeLessThanOrEqual(1);
    await assertNoSeriousA11yViolations(page);
  });

  test("candidate sign-in exposes labelled profile, consent, and resume views", async ({
    page
  }) => {
    await signIn(page, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);

    await page.getByRole("button", { name: "Candidate Profile & Consents" }).click();
    await expect(page.getByLabel("Full Name")).toHaveValue("Jordan Rivera");
    await expect(page.getByText("Privacy & Consent Records")).toBeVisible();
    await assertNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Resumes & Analysis" }).click();
    await expect(page.getByText("jordan-rivera-demo-resume.pdf").first()).toBeVisible();
  });

  test("administrator can open the audit console", async ({ page }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Admin & Audit" }).click();
    await expect(page.getByRole("heading", { name: "Users & RBAC" })).toBeVisible();
    await expect(page.getByText(ADMIN_EMAIL).first()).toBeVisible();
    await assertNoSeriousA11yViolations(page);
  });
});

test.describe("candidate interview journey", () => {
  test("starts a company-grounded interview and records an evaluated answer", async ({
    page
  }) => {
    test.setTimeout(150_000);
    await signIn(page, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);
    await page.getByRole("button", { name: "Live Interview" }).click();
    await expect(page.getByRole("heading", { name: "Technical interview" })).toBeVisible();

    await page.getByLabel("Company").selectOption({ label: "Acme Cloud (Synthetic)" });
    await page.getByLabel("Role").selectOption({ label: "Backend Engineer" });
    await page
      .getByLabel("Resume")
      .selectOption({ label: "jordan-rivera-demo-resume.pdf" });

    await page.getByRole("button", { name: "Start New Interview Session" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Interview session created and started." })
    ).toBeVisible();
    await expect(page.getByText("IN_PROGRESS").first()).toBeVisible();

    const codingExercise = page.getByRole("heading", { name: /Coding exercise/ });
    if (await codingExercise.isVisible().catch(() => false)) {
      await page
        .getByLabel(/Program \(graded on submission\)/)
        .fill("values = list(map(int, input().split()))\nprint(max(values[1:]))\n");
    } else {
      await page
        .getByLabel("Interview answer")
        .fill(
          "I would model this with an explicit invariant, bound the failure domain, and measure p99 latency. " +
            "For the outbox claim I used PostgreSQL SELECT FOR UPDATE SKIP LOCKED with an idempotency key, " +
            "exponential backoff, and dead-letter handling to preserve ordering without unbounded WAL growth."
        );
    }

    await page.getByRole("button", { name: "Submit Answer" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: /Answer recorded|Duplicate submission/ })
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Turn History & Evaluations" })).toBeVisible();
    await assertNoSeriousA11yViolations(page);
  });
});
