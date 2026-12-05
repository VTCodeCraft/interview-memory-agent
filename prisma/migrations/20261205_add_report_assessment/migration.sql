ALTER TABLE "Report"
  ADD COLUMN "assessment" JSONB,
  ALTER COLUMN "overallScore" DROP NOT NULL,
  ALTER COLUMN "technicalScore" DROP NOT NULL,
  ALTER COLUMN "communicationScore" DROP NOT NULL,
  ALTER COLUMN "confidenceScore" DROP NOT NULL,
  ALTER COLUMN "behavioralScore" DROP NOT NULL,
  ALTER COLUMN "problemSolvingScore" DROP NOT NULL;
