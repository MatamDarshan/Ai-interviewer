import { createHmac } from "node:crypto";
import {
  CodeTestSummarySchema,
  type CodeEvaluation,
  type CodeRunnerLanguage,
  type CodingChallenge,
  type InterviewQuestionFormat,
  type TurnPromptKind
} from "@interviewer/shared-contracts";
import { getEnv } from "../../config/env.js";
import { logger } from "../../lib/logger.js";

const challenges: [CodingChallenge, CodingChallenge] = [
  {
    id: "array-max-v1",
    title: "Largest integer",
    prompt: "Read N (1–100), followed by N space-separated integers from −10,000 to 10,000. Print the largest integer.",
    exampleInput: "5\n2 -9 14 7 1",
    exampleOutput: "14"
  },
  {
    id: "array-distinct-v1",
    title: "Distinct integers",
    prompt: "Read N (1–100), followed by N space-separated integers from −10,000 to 10,000. Print the number of distinct integers.",
    exampleInput: "6\n9 9 -3 2 -3 4",
    exampleOutput: "4"
  }
];

export function getCodingChallenge(turn: {
  id: string;
  promptKind: TurnPromptKind;
  questionCategory: InterviewQuestionFormat;
}): CodingChallenge | null {
  if (turn.promptKind !== "PRIMARY_QUESTION" || turn.questionCategory !== "CODING" || !getEnv().CODE_RUNNER_URL) {
    return null;
  }
  return challenges[Number.parseInt(turn.id[0]!, 16) % 2]!;
}

function createHiddenCases(challenge: CodingChallenge, turnId: string, token: string) {
  const bytes = createHmac("sha256", token).update(`${challenge.id}:${turnId}`).digest();
  const values = Array.from({ length: 10 }, (_, index) => bytes.readUInt16BE(index * 2) % 20_001 - 10_000);
  const inputs = [
    [values[0]!],
    values.slice(1, 5).map((value) => -1 - Math.abs(value % 10_000)),
    [values[5]!, values[6]!, values[5]!, values[6]!],
    [...values, ...values.slice(1, 4)]
  ];
  return inputs.map((input) => ({
    stdin: `${input.length}\n${input.join(" ")}\n`,
    expected: String(challenge.id === "array-max-v1" ? Math.max(...input) : new Set(input).size)
  }));
}

export async function gradeCodeSubmission(params: {
  challenge: CodingChallenge;
  turnId: string;
  language: CodeRunnerLanguage;
  source: string;
}): Promise<CodeEvaluation> {
  const { CODE_RUNNER_URL, CODE_RUNNER_TOKEN } = getEnv();
  const { challenge, turnId, language, source } = params;
  const cases = createHiddenCases(challenge, turnId, CODE_RUNNER_TOKEN);
  const result: CodeEvaluation = { challengeId: challenge.id, language, tests: null };
  try {
    const response = await fetch(new URL("/evaluate", CODE_RUNNER_URL), {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${CODE_RUNNER_TOKEN}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ language, source, cases }),
      signal: AbortSignal.timeout(65_000)
    });
    if (!response.ok) throw new Error(`Runner returned HTTP ${response.status}`);
    result.tests = CodeTestSummarySchema.parse(await response.json());
    if (result.tests.total !== cases.length) throw new Error("Runner returned an incorrect case count");
    return result;
  } catch (error) {
    logger.warn({ turnId, errorName: error instanceof Error ? error.name : "Unknown" }, "Coding evaluation unavailable");
    return { ...result, tests: null };
  }
}
