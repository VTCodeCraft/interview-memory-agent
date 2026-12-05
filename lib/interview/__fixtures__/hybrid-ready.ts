export function hybridReadyFixture() {
  return {
    activeClientId: "tab-a",
    questions: [{
      sequence: 1,
      category: "Development",
      difficulty: "MEDIUM",
      displayQuestion: "What led you to move the billing service from polling to webhooks?",
      ttsTranscript: "What led you to move the billing service from polling to webhooks?",
      expectedDiscussion: "Describe the problem and the change you owned.",
      origin: "opening",
    }],
    voicePlan: {
      version: 1,
      organizationProfile: "STARTUP",
      strategyVersion: "pilot-v1",
      experienceBand: "intermediate",
      conversationPrompt: "Looking back at that migration, what would you do differently the second time?",
      slots: [
        {
          category: "Development",
          difficulty: "MEDIUM",
          skill: "Idempotent webhook processing",
          expectedDiscussion: "Identify stable identifiers and handle duplicate delivery.",
          evidence: [{ id: "resume-webhooks", excerpt: "Migrated Acme billing from polling to webhooks." }],
          backup: { text: "How did you prevent duplicate webhook deliveries from charging customers twice?", referenceId: "resume-webhooks" },
        },
        {
          category: "Operations",
          difficulty: "MEDIUM",
          skill: "Monitoring asynchronous failures",
          expectedDiscussion: "Describe how you would detect delivery failures and confirm recovery.",
          evidence: [{ id: "jd-delivery", excerpt: "The role owns asynchronous payment workflows and monitoring." }],
          backup: { text: "What signal would alert you that a payment event had stopped reaching its destination?", referenceId: "jd-delivery" },
        },
        {
          category: "Ownership",
          difficulty: "EASY",
          skill: "Communicating incidents",
          expectedDiscussion: null,
          evidence: [{ id: "memory-outage", excerpt: "A prior interview noted limited detail on escalation during an outage." }],
          backup: { text: "Who would you notify first if webhook delays affected customer billing?", referenceId: "memory-outage" },
        },
      ],
    },
  };
}
