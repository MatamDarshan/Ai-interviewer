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
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/Password/).fill(password);
  await page.locator("form").getByRole("button", { name: "Sign In", exact: true }).click();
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
    await page.screenshot({ path: test.info().outputPath("homepage.png"), fullPage: true });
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
    await page.screenshot({ path: test.info().outputPath("homepage.png"), fullPage: true });
  });

  test("public preparation navigation offers a clear sign-in step", async ({ page }) => {
    await page.goto("/");
    for (const name of ["My resume", "Interview practice", "Company prep"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await expect(page.getByRole("button", { name: "Sign in to get started" })).toBeVisible();
    }
    await page.getByRole("button", { name: "Sign in to get started" }).click();
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    await assertNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Register Candidate" }).click();
    await expect(page.getByLabel("Full Name")).toBeVisible();
    await assertNoSeriousA11yViolations(page);
  });

  test("candidate sign-in exposes labelled profile, consent, and resume views", async ({
    page
  }) => {
    await signIn(page, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);

    await page.getByRole("button", { name: "My profile" }).click();
    await expect(page.getByLabel("Full Name")).toHaveValue("Jordan Rivera");
    await expect(page.getByText("Privacy & Consent Records")).toBeVisible();
    await assertNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "My resume" }).click();
    await expect(page.getByText("jordan-rivera-demo-resume.pdf").first()).toBeVisible();
  });

  test("administrator can open the audit console", async ({ page }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.getByText("Account & tools", { exact: true }).click();
    await page.getByRole("button", { name: "Admin & Audit" }).click();
    await expect(page.getByRole("heading", { name: "Users & RBAC" })).toBeVisible();
    await expect(page.getByText(ADMIN_EMAIL).first()).toBeVisible();
    await assertNoSeriousA11yViolations(page);
  });
});

test.describe("candidate interview journey", () => {
  test("opens local voice practice without a typed answer or transcript", async ({ page }) => {
    await signIn(page, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);
    await page.getByRole("button", { name: "Interview practice" }).click();
    await expect(page.getByRole("heading", { name: "Local voice interview" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start local voice interview" })).toBeEnabled();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByLabel("Live transcript")).toHaveCount(0);
    await page.getByRole("button", { name: "Text and coding" }).click();
    await expect(page.getByLabel("Choose your resume")).toBeVisible();
  });

  test("listens after each question and automatically sends successive spoken answers", async ({ page }) => {
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (!constraints?.audio) return original(constraints);
        const context = new AudioContext();
        await context.resume();
        const stream = context.createMediaStreamDestination();
        const tone = context.createOscillator();
        const gain = context.createGain();
        const backgroundNoise = 0.012;
        gain.gain.value = backgroundNoise;
        tone.connect(gain).connect(stream);
        tone.start();
        window.addEventListener("voice-test-noise", () => {
          gain.gain.setValueAtTime(0.15, context.currentTime);
          gain.gain.setValueAtTime(backgroundNoise, context.currentTime + 0.08);
        });
        window.addEventListener("voice-test-speak", () => {
          gain.gain.setValueAtTime(0.15, context.currentTime);
          gain.gain.setValueAtTime(backgroundNoise, context.currentTime + 0.55);
        });
        return stream.stream;
      };
    });
    const id = "a".repeat(32);
    const endpoints: string[] = [];
    const wav = Buffer.alloc(44 + 48000);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(24000, 24);
    wav.writeUInt32LE(48000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    await page.route("http://127.0.0.1:8210/sessions**", async (route) => {
      const request = route.request();
      const headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      };
      if (request.method() === "OPTIONS" || request.method() === "DELETE") {
        await route.fulfill({ status: 204, headers });
        return;
      }
      const endpoint = new URL(request.url()).pathname.split("/").at(-1)!;
      endpoints.push(endpoint);
      if (endpoint === "sessions") {
        expect(request.postDataJSON().projects.length).toBeGreaterThan(0);
        await route.fulfill({ status: 201, headers, json: { id } });
        return;
      }
      if (endpoint === "audio") expect(request.postDataBuffer()?.subarray(0, 4).toString()).toBe("RIFF");
      await route.fulfill({ headers, contentType: "audio/wav", body: wav });
    });

    await signIn(page, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);
    await page.getByRole("button", { name: "Interview practice" }).click();
    await page.getByRole("button", { name: "Start local voice interview" }).click();
    await expect(page.getByRole("status").filter({ hasText: "The interviewer is speaking." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Finish speaking" })).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Listening. Speak" })).toBeVisible();
    expect(endpoints).toEqual(["sessions", "opening"]);
    await page.getByRole("button", { name: "Replay question" }).click();
    await expect(page.getByRole("status").filter({ hasText: "The interviewer is speaking." })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Listening. Speak" })).toBeVisible();
    await page.evaluate(async () => {
      window.dispatchEvent(new Event("voice-test-noise"));
      await new Promise((resolve) => window.setTimeout(resolve, 1800));
    });
    expect(endpoints).toEqual(["sessions", "opening"]);
    for (let turn = 1; turn <= 2; turn++) {
      await page.evaluate(() => window.dispatchEvent(new Event("voice-test-speak")));
      await expect.poll(() => endpoints.filter((endpoint) => endpoint === "audio")).toHaveLength(turn);
      await expect(page.getByRole("status").filter({ hasText: "Listening. Speak" })).toBeVisible();
    }
    await page.getByRole("button", { name: "End voice interview" }).click();
  });

  test("starts resume-only text practice without a company and exposes answer feedback", async ({ page }) => {
    await signIn(page, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);
    await page.getByRole("button", { name: "Interview practice", exact: true }).click();
    await page.getByRole("button", { name: "Text and coding", exact: true }).click();
    await expect(page.getByRole("radio", { name: /My resume & projects/ })).toBeChecked();
    await expect(page.getByLabel("Company to prepare for")).toHaveCount(0);
    await expect(page.getByLabel("Target role", { exact: true })).toHaveCount(0);
    await page.getByLabel("Choose your resume").selectOption({ label: "jordan-rivera-demo-resume.pdf" });
    await page.getByLabel("Target number of questions").fill("3");
    await page.getByRole("button", { name: "Start practice interview", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your resume & projects", exact: true })).toBeVisible();
    await expect(page.getByText(/Your resume states:/).first()).toBeVisible();
    await page.getByLabel("Interview answer").fill("I implemented the PostgreSQL outbox worker. I used a database transaction to write the event and business change atomically, with idempotency keys and bounded retries for duplicate deliveries. I tested rollback and duplicate events. The trade-off was polling latency and additional storage.");
    await page.getByRole("button", { name: "Submit answer", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Answer recorded" })).toBeVisible();
    await page.getByText("Review your answers", { exact: false }).click();
    await expect(page.getByText(/Evaluation provider:/).first()).toBeVisible();
    await assertNoSeriousA11yViolations(page);
  });

  test("starts a company-grounded interview and records an evaluated answer", async ({
    page
  }) => {
    test.setTimeout(150_000);
    await signIn(page, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);
    await page.getByRole("button", { name: "Interview practice" }).click();
    await page.getByRole("button", { name: "Text and coding", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Make your next interview a practice run." })).toBeVisible();
    await page.getByRole("radio", { name: /A specific company/ }).check();

    await page.getByLabel("Company to prepare for").selectOption({ label: "Acme Cloud (sample company)" });
    await page.getByLabel("Target role").selectOption({ label: "Backend Engineer" });
    await page
      .getByLabel("Choose your resume")
      .selectOption({ label: "jordan-rivera-demo-resume.pdf" });

    await page.getByRole("button", { name: "Start practice interview" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Interview session created and started." })
    ).toBeVisible();
    await expect(page.getByText("In progress").first()).toBeVisible();

    const codingExercise = page.getByRole("heading", { name: /Coding exercise/ });
    if (await codingExercise.isVisible().catch(() => false)) {
      await page
        .getByLabel(/Your program/)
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

    await page.getByRole("button", { name: "Submit answer" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: /Answer recorded|Duplicate submission/ })
    ).toBeVisible();
    await expect(page.getByText("Review your answers", { exact: false })).toBeVisible();
    await assertNoSeriousA11yViolations(page);
  });
});
