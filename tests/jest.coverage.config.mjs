// Lives under tests/ because Fern regenerates jest.config.mjs; run with `npx jest -c tests/jest.coverage.config.mjs`.
import base from "../jest.config.mjs";

/** @type {import('jest').Config} */
export default {
    ...base,
    rootDir: "..",
    collectCoverage: true,
    collectCoverageFrom: ["src/**/*.ts"],
    coverageReporters: ["text-summary", "json-summary", "lcov"],
    // No coverageThreshold: Jest 29 threshold checks call glob.default.sync, which the pinned glob 14 lacks.
};
