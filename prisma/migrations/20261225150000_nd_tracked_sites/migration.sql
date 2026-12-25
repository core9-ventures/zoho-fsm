-- Non Dedicated: the plants ND follows (empty: every plant).
ALTER TABLE "NdFixedRule" ADD COLUMN "trackedSites" TEXT[] DEFAULT ARRAY[]::TEXT[];
