from typing import Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field


HealthStatus = Literal["healthy", "degraded", "unhealthy"]


class DependencyHealth(BaseModel):
    status: HealthStatus
    latencyMs: int | None = None
    detail: str | None = None


class AiDependenciesHealth(BaseModel):
    qdrant: DependencyHealth


class AiServiceHealthResponse(BaseModel):
    service: Literal["ai-service"] = "ai-service"
    status: HealthStatus
    version: str
    timestamp: str
    llmPrimaryProvider: str
    embeddingModel: str
    embeddingDim: int
    dependencies: AiDependenciesHealth


class InternalEchoRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    message: str = Field(min_length=1, max_length=500)


class InternalEchoResponse(BaseModel):
    requestId: UUID
    service: Literal["ai-service"] = "ai-service"
    echo: str
    authenticated: bool
    timestamp: str


ClaimType = Literal[
    "EDUCATION",
    "SKILL",
    "LANGUAGE",
    "EXPERIENCE",
    "PROJECT",
    "TECHNOLOGY",
    "CERTIFICATION",
    "ACHIEVEMENT",
    "CONCEPT",
]
ClaimSourceType = Literal["EXPLICITLY_STATED", "AI_INFERRED"]
VerificationPriority = Literal["HIGH", "MEDIUM", "LOW"]


class ExplicitEvidenceItem(BaseModel):
    label: str = Field(min_length=1)
    detail: str | None = None
    evidenceExcerpt: str = Field(min_length=1)
    evidenceVerified: bool = False
    confidence: float = Field(ge=0.0, le=1.0)


class InferredTechnicalConcept(BaseModel):
    concept: str = Field(min_length=1)
    rationale: str = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)


class ExtractedProject(BaseModel):
    name: str = Field(min_length=1)
    summary: str = Field(min_length=1)
    technologies: list[str] = Field(default_factory=list)
    technicalConceptsExplicit: list[str] = Field(default_factory=list)
    technicalConceptsInferred: list[InferredTechnicalConcept] = Field(default_factory=list)
    evidenceExcerpt: str = Field(min_length=1)
    evidenceVerified: bool = False
    confidence: float = Field(ge=0.0, le=1.0)


class ResumeExplicitData(BaseModel):
    education: list[ExplicitEvidenceItem] = Field(default_factory=list)
    skills: list[ExplicitEvidenceItem] = Field(default_factory=list)
    programmingLanguages: list[ExplicitEvidenceItem] = Field(default_factory=list)
    experience: list[ExplicitEvidenceItem] = Field(default_factory=list)
    projects: list[ExtractedProject] = Field(default_factory=list)
    technologies: list[ExplicitEvidenceItem] = Field(default_factory=list)
    certifications: list[ExplicitEvidenceItem] = Field(default_factory=list)
    achievements: list[ExplicitEvidenceItem] = Field(default_factory=list)


class ResumeInferredInsight(BaseModel):
    concept: str = Field(min_length=1)
    category: str = Field(min_length=1)
    rationale: str = Field(min_length=1)
    evidenceExcerpt: str = Field(min_length=1)
    evidenceVerified: bool = False
    confidence: float = Field(ge=0.0, le=1.0)


class InternalResumeClaimInput(BaseModel):
    claimType: ClaimType
    sourceType: ClaimSourceType
    statement: str = Field(min_length=1)
    evidenceExcerpt: str = Field(min_length=1)
    evidenceVerified: bool
    confidenceScore: float = Field(ge=0.0, le=1.0)
    technicalConcepts: list[str] = Field(default_factory=list)
    verificationPriority: VerificationPriority
    probingAngles: list[str] = Field(default_factory=list)


class InternalResumeAnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    resumeId: UUID
    mimeType: Literal[
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ]
    filename: str = Field(min_length=1, max_length=255)
    contentBase64: str = Field(min_length=1)


class InternalResumeAnalyzeResponse(BaseModel):
    requestId: UUID
    resumeId: UUID
    extractedText: str
    injectionFlags: list[str] = Field(default_factory=list)
    summary: str
    explicitData: ResumeExplicitData
    inferredInsights: list[ResumeInferredInsight] = Field(default_factory=list)
    claims: list[InternalResumeClaimInput] = Field(default_factory=list)
    providerUsed: str
    modelUsed: str
    promptVersion: str


ContentOrigin = Literal["SOURCE_BACKED", "AI_GENERATED"]
KbSourceType = Literal[
    "OFFICIAL_SPEC",
    "CURATED_TEXTBOOK",
    "ACADEMIC_NOTES",
    "CURATED_SAMPLE",
    "AI_SYNTHESIZED",
]


class InternalKbChunkIndexRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    documentId: UUID
    title: str = Field(min_length=1)
    content: str = Field(min_length=1)
    domainSlug: str = Field(min_length=1)
    topicSlug: str | None = None
    conceptSlug: str | None = None
    prerequisiteSlugs: list[str] = Field(default_factory=list)
    contentOrigin: ContentOrigin
    sourceName: str | None = None
    sourceUrl: str | None = None
    sourceType: KbSourceType
    version: int = Field(ge=1)
    verifiedAt: str | None = None
    metadata: dict = Field(default_factory=dict)
    replaceExistingDocumentChunks: bool = True


class InternalKbIndexedChunk(BaseModel):
    chunkIndex: int
    content: str
    chunkHash: str
    tokenEstimate: int
    qdrantPointId: UUID


class InternalKbChunkIndexResponse(BaseModel):
    requestId: UUID
    documentId: UUID
    collectionName: str
    embeddingModel: str
    embeddingDim: int
    chunks: list[InternalKbIndexedChunk]


class InternalKbRetrieveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    query: str = Field(min_length=1)
    domainSlug: str | None = None
    topicSlug: str | None = None
    conceptSlug: str | None = None
    contentOrigin: ContentOrigin | None = None
    version: int | None = Field(default=None, ge=1)
    verifiedOnly: bool = False
    limit: int = Field(default=8, ge=1, le=50)


class KbSearchHitDto(BaseModel):
    chunkId: UUID
    documentId: UUID
    score: float
    content: str
    chunkIndex: int
    domainSlug: str
    topicSlug: str | None = None
    conceptSlug: str | None = None
    prerequisiteSlugs: list[str] = Field(default_factory=list)
    contentOrigin: ContentOrigin
    sourceName: str | None = None
    sourceUrl: str | None = None
    sourceType: KbSourceType
    version: int
    verifiedAt: str | None = None
    metadata: dict = Field(default_factory=dict)


class InternalKbRetrieveResponse(BaseModel):
    requestId: UUID
    collectionName: str
    embeddingModel: str
    embeddingDim: int
    hits: list[KbSearchHitDto]


class InternalKbHybridRetrieveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    query: str = Field(min_length=1)
    domainSlug: str | None = None
    topicSlug: str | None = None
    conceptSlug: str | None = None
    contentOrigin: ContentOrigin | None = None
    version: int | None = Field(default=None, ge=1)
    verifiedOnly: bool = False
    useHybrid: bool = True
    useReranker: bool = True
    limit: int = Field(default=8, ge=1, le=30)


class KbHybridHitDto(BaseModel):
    chunkId: UUID
    documentId: UUID
    content: str
    chunkIndex: int
    domainSlug: str
    topicSlug: str | None = None
    conceptSlug: str | None = None
    prerequisiteSlugs: list[str] = Field(default_factory=list)
    contentOrigin: ContentOrigin
    sourceName: str | None = None
    sourceUrl: str | None = None
    sourceType: KbSourceType
    version: int
    verifiedAt: str | None = None
    denseScore: float | None = None
    sparseScore: float | None = None
    fusedScore: float
    rerankScore: float | None = None
    relevanceConfidence: float = Field(ge=0.0, le=1.0)
    metadata: dict = Field(default_factory=dict)


class InternalKbHybridRetrieveResponse(BaseModel):
    requestId: UUID
    collectionName: str
    sparseCollectionName: str
    embeddingModel: str
    embeddingDim: int
    rerankerMode: str
    hits: list[KbHybridHitDto]


CompanyPublicOrigin = Literal[
    "OFFICIAL_COMPANY_INFO",
    "CANDIDATE_REPORTED",
    "THIRD_PARTY_ARTICLE",
]
CompanyReliabilityTier = Literal["HIGH", "MEDIUM", "LOW", "UNVERIFIED"]


class InternalCompanySearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    companyName: str = Field(min_length=1, max_length=160)
    officialDomain: str | None = None
    roleTitle: str | None = None
    query: str = Field(min_length=2, max_length=500)
    maxResults: int = Field(default=5, ge=1, le=15)


class InternalCompanySearchHit(BaseModel):
    url: str
    title: str
    snippet: str
    publisher: str | None = None
    publicationDate: str | None = None
    provenanceType: CompanyPublicOrigin
    reliabilityTier: CompanyReliabilityTier
    confidenceScore: float = Field(ge=0.0, le=1.0)
    injectionFlags: list[str] = Field(default_factory=list)


class InternalCompanySearchResponse(BaseModel):
    requestId: UUID
    providerUsed: str
    retrievedAt: str
    hits: list[InternalCompanySearchHit]


InterviewQuestionFormat = Literal[
    "CONCEPTUAL",
    "CODING",
    "DEBUGGING",
    "OUTPUT_BASED",
    "SCENARIO",
    "ARCHITECTURE",
    "COMPARISON",
    "PROJECT_BASED",
]
QuestionSourceClassification = Literal[
    "REPORTED_COMPANY_QUESTION",
    "ADAPTED_COMPANY_QUESTION",
    "RESUME_PROJECT_QUESTION",
    "STANDARD_ROLE_FALLBACK",
    "AI_GENERATED_SUGGESTION",
]


class ExpectedAnswerPayload(BaseModel):
    summary: str = Field(min_length=1)
    keyPoints: list[str] = Field(min_length=1)
    expectedComplexity: str | None = None
    referenceSolution: str | None = None


class RubricCriterionPayload(BaseModel):
    criterion: str = Field(min_length=1)
    weight: float = Field(gt=0.0, le=1.0)
    requiredSignals: list[str] = Field(min_length=1)
    redFlags: list[str] = Field(default_factory=list)


class EvaluationRubricPayload(BaseModel):
    maxScore: float = Field(default=10.0, gt=0.0)
    passingScore: float = Field(default=6.0, ge=0.0)
    criteria: list[RubricCriterionPayload] = Field(min_length=1)


class AdaptiveFollowUpPayload(BaseModel):
    triggerCondition: Literal[
        "IF_VAGUE",
        "IF_MISSING_EDGE_CASE",
        "IF_MISCONCEPTION_DETECTED",
        "IF_STRONG_PROBE_DEEPER",
    ]
    prompt: str = Field(min_length=1)
    targetConceptSlug: str | None = None


class QuestionSourceReferencePayload(BaseModel):
    sourceUrl: str | None = None
    sourceTitle: str | None = None
    sourceName: str | None = None
    publicationDate: str | None = None
    reportedInterviewDate: str | None = None
    companyReportedQuestionId: UUID | None = None
    kbQuestionId: UUID | None = None
    resumeClaimId: UUID | None = None
    resumeEvidenceExcerpt: str | None = None
    adaptedFromLabel: str | None = None


class InternalQuestionResumeClaimInput(BaseModel):
    id: UUID
    claimType: str
    sourceType: str
    statement: str
    evidenceExcerpt: str
    technicalConcepts: list[str] = Field(default_factory=list)
    probingAngles: list[str] = Field(default_factory=list)
    verificationPriority: str


class InternalQuestionReportedInput(BaseModel):
    id: UUID
    questionText: str
    questionCategory: str
    provenanceType: str
    sourceUrl: str | None = None
    sourceTitle: str | None = None
    publicationDate: str | None = None
    reportedInterviewDate: str | None = None
    reliabilityTier: CompanyReliabilityTier
    confidenceScore: float = Field(ge=0.0, le=1.0)
    kbDomainHints: list[str] = Field(default_factory=list)


class InternalQuestionKbInput(BaseModel):
    id: UUID
    domainSlug: str
    questionType: str
    prompt: str
    starterCode: str | None = None
    language: str | None = None
    expectedOutput: str | None = None
    expectedAnswer: ExpectedAnswerPayload
    evaluationRubric: EvaluationRubricPayload
    evidenceRequirements: list[str] = Field(default_factory=list)
    adaptiveFollowUps: list[AdaptiveFollowUpPayload] = Field(default_factory=list)
    contentOrigin: str
    sourceName: str | None = None
    sourceUrl: str | None = None


class InternalQuestionConceptSummary(BaseModel):
    slug: str
    title: str
    definition: str | None = None
    misconceptions: list[str] = Field(default_factory=list)


class InternalGenerateCompanyQuestionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    companyName: str = Field(min_length=1)
    roleTitle: str = Field(min_length=1)
    roundType: str | None = None
    jobDescriptionText: str = ""
    jdFocusAreas: list[str] = Field(default_factory=list)
    resumeSummary: str = ""
    resumeClaims: list[InternalQuestionResumeClaimInput] = Field(default_factory=list)
    reportedQuestions: list[InternalQuestionReportedInput] = Field(default_factory=list)
    kbQuestions: list[InternalQuestionKbInput] = Field(default_factory=list)
    kbConcepts: list[InternalQuestionConceptSummary] = Field(default_factory=list)
    mandatoryTopics: list[str] = Field(default_factory=list)
    categories: list[InterviewQuestionFormat] = Field(default_factory=list)
    targetQuestionCount: int = Field(default=8, ge=3, le=25)
    targetDurationSec: int = Field(default=3600, ge=300, le=10800)
    preferReportedQuestions: bool = True
    includeAiSynthesis: bool = True


class InternalGeneratedQuestionItem(BaseModel):
    questionCategory: InterviewQuestionFormat
    sourceClassification: QuestionSourceClassification
    prompt: str = Field(min_length=8)
    starterCode: str | None = None
    language: str | None = None
    expectedOutput: str | None = None
    expectedAnswer: ExpectedAnswerPayload
    evaluationRubric: EvaluationRubricPayload
    evidenceRequirements: list[str] = Field(min_length=1)
    adaptiveFollowUps: list[AdaptiveFollowUpPayload] = Field(default_factory=list)
    topicTags: list[str] = Field(min_length=1)
    estimatedDurationSec: int = Field(default=360, ge=60, le=3600)
    sourceReference: QuestionSourceReferencePayload
    reliabilityTier: CompanyReliabilityTier
    confidenceScore: float = Field(ge=0.0, le=1.0)
    isFallback: bool = False


class InternalGenerateCompanyQuestionsResponse(BaseModel):
    requestId: UUID
    usedFallbackStrategy: bool
    fallbackReason: str | None = None
    llmSynthesisUsed: bool
    llmProviderUsed: str | None = None
    llmModelUsed: str | None = None
    llmStatusNote: str
    questions: list[InternalGeneratedQuestionItem]


TurnPromptKind = Literal["PRIMARY_QUESTION", "FOLLOW_UP", "CLARIFICATION", "HINT"]
AnswerSubmissionStatus = Literal["RECORDED", "EVALUATED", "EVALUATION_DEGRADED"]


class InternalPhraseQuestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    companyName: str = Field(min_length=1)
    roleTitle: str = Field(min_length=1)
    questionCategory: InterviewQuestionFormat
    promptKind: TurnPromptKind
    basePrompt: str = Field(min_length=1)
    previousAnswerSummary: str | None = None
    missingSignals: list[str] = Field(default_factory=list)
    requestedAssistance: Literal["NONE", "CLARIFICATION", "HINT"] = "NONE"


class InternalPhraseQuestionResponse(BaseModel):
    requestId: UUID
    phrasedPrompt: str = Field(min_length=1)
    llmUsed: bool
    providerUsed: str
    note: str | None = None


class RubricCriterionScorePayload(BaseModel):
    criterion: str
    weight: float = Field(ge=0.0, le=1.0)
    awardedRatio: float = Field(ge=0.0, le=1.0)
    awardedScore: float = Field(ge=0.0)
    maxScore: float = Field(gt=0.0)
    reasoning: str
    matchedSignals: list[str] = Field(default_factory=list)
    missingSignals: list[str] = Field(default_factory=list)


class EvaluationDimensionsPayload(BaseModel):
    technicalCorrectnessAndDepth: float = Field(ge=0.0, le=1.0)
    explanationAndReasoning: float = Field(ge=0.0, le=1.0)
    practicalApplication: float = Field(ge=0.0, le=1.0)
    problemSolvingApproach: float = Field(ge=0.0, le=1.0)


class InternalEvaluateAnswerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    companyName: str = Field(min_length=1)
    roleTitle: str = Field(min_length=1)
    questionCategory: InterviewQuestionFormat
    questionPrompt: str = Field(min_length=1)
    expectedAnswerSummary: str = Field(min_length=1)
    expectedKeyPoints: list[str] = Field(default_factory=list)
    evaluationRubric: EvaluationRubricPayload
    evidenceRequirements: list[str] = Field(default_factory=list)
    candidateAnswerText: str = Field(min_length=1)
    codeSnippet: str | None = None
    codeLanguage: str | None = None


class InternalEvaluateAnswerResponse(BaseModel):
    requestId: UUID
    score: float = Field(ge=0.0)
    maxScore: float = Field(gt=0.0)
    passingScore: float = Field(ge=0.0)
    dimensions: EvaluationDimensionsPayload
    rubricBreakdown: list[RubricCriterionScorePayload]
    observedEvidence: list[str]
    missingSignals: list[str]
    redFlagsTriggered: list[str] = Field(default_factory=list)
    recommendedAction: Literal[
        "ADVANCE",
        "FOLLOW_UP_CLARIFICATION",
        "FOLLOW_UP_DEEPEN",
        "OFFER_HINT",
    ]
    aiFeedback: str
    confidenceScore: float = Field(ge=0.0, le=1.0)
    providerUsed: str
    llmUsed: bool


class InternalReportTurnInput(BaseModel):
    turnIndex: int = Field(ge=1)
    questionCategory: InterviewQuestionFormat
    sourceClassification: QuestionSourceClassification
    promptDisplayed: str
    topicTags: list[str] = Field(default_factory=list)
    candidateAnswerText: str | None = None
    answerStatus: AnswerSubmissionStatus
    score: float | None = None
    maxScore: float
    observedEvidence: list[str] = Field(default_factory=list)
    missingSignals: list[str] = Field(default_factory=list)
    aiFeedback: str | None = None


class InternalGenerateReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requestId: UUID
    sessionId: UUID
    companyName: str
    roleTitle: str
    completionStatus: Literal["COMPLETED", "INCOMPLETE"]
    incompletionReason: str | None = None
    mandatoryTopics: list[str] = Field(default_factory=list)
    coveredTopics: list[str] = Field(default_factory=list)
    uncoveredMandatoryTopics: list[str] = Field(default_factory=list)
    elapsedActiveSec: int = Field(ge=0)
    estimatedDurationSec: int = Field(gt=0)
    extensionSec: int = Field(ge=0)
    turns: list[InternalReportTurnInput] = Field(default_factory=list)


class TechnicalSkillAssessmentItem(BaseModel):
    topic: str
    scoreRatio: float | None = Field(default=None, ge=0.0, le=1.0)
    status: Literal["DEMONSTRATED", "PARTIAL", "UNCOVERED", "EVALUATION_DEGRADED"]
    observedEvidence: list[str] = Field(default_factory=list)


class InternalGenerateReportResponse(BaseModel):
    requestId: UUID
    summary: str
    overallScore: float = Field(ge=0.0)
    maxPossibleScore: float = Field(ge=0.0)
    observedStrengths: list[str]
    aiFeedbackInsights: list[str]
    improvementAreas: list[str]
    technicalSkillsAssessment: list[TechnicalSkillAssessmentItem]
    companyRoleGaps: list[str]
    recommendedLearningTopics: list[str]
    providerUsed: str
    llmUsed: bool
