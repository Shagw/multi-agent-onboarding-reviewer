import './env.js'; // must stay first
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { seedIfEmpty } from './db/seed.js';
import { Supervisor } from './orchestrator/supervisor.js';
import { createApiRouter } from './routes/api.js';

const PORT = Number(process.env.PORT ?? 4000);

seedIfEmpty();
const supervisor = new Supervisor();

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173' }));
app.use(express.json({ limit: '1mb' }));
app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/api', createApiRouter(supervisor));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`Onboarding reviewer API on http://localhost:${PORT} (LLM: ${supervisor.llmName})`);
});
