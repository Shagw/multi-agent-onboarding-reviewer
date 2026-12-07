// Imported first by every test file (ESM evaluates imports in order), so the
// database module and LLM factory see these values before they initialise.
process.env.DB_PATH = ':memory:';
process.env.LLM_PROVIDER = 'mock';
