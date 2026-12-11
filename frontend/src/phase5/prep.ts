// Rules-based interview prep (no AI): a small built-in question bank per category + checklist from missing skills.
import type { JobWithMatch } from '../lib/types';
import type { PrepChecklistItem, PrepInput, PrepTopic } from './types';

export const QUESTION_BANK: Record<string, string[]> = {
  'Core Java': [
    'Explain how HashMap works internally (hashing, buckets, treeification).',
    'Difference between ==, equals() and hashCode() contracts.',
    'Checked vs unchecked exceptions — when to use each?',
    'How do the JVM memory areas (heap, stack, metaspace) and GC work?',
    'Explain volatile, synchronized and the java.util.concurrent locks.',
    'What changed in Java 8–21 that you use daily (streams, records, sealed types, virtual threads)?',
  ],
  'Spring Boot': [
    'How does auto-configuration work in Spring Boot?',
    'Bean scopes and the bean lifecycle.',
    'How does @Transactional work (proxies, propagation, rollback rules)?',
    'How do you handle exceptions globally in a REST API?',
    'Profiles and externalised configuration — how do you manage secrets?',
  ],
  Microservices: [
    'How do services communicate (sync REST vs async messaging) and when to pick each?',
    'Explain the circuit breaker, retry and timeout patterns.',
    'How do you keep data consistent across services (saga, outbox)?',
    'Service discovery, API gateway and config server — what problem does each solve?',
    'How do you trace a request across services (correlation IDs, distributed tracing)?',
  ],
  SQL: [
    'Difference between INNER, LEFT and FULL joins with an example.',
    'How do indexes work and when can they hurt performance?',
    'Write a query for the second-highest salary per department.',
    'Explain transaction isolation levels and the anomalies they prevent.',
    'How do you find and fix a slow query (EXPLAIN plans)?',
  ],
  Angular: [
    'Components, services and dependency injection in Angular.',
    'Change detection: default vs OnPush, and signals.',
    'Observables vs Promises; common RxJS operators you use.',
    'How do you structure routing with lazy loading and guards?',
  ],
  Kafka: [
    'Topics, partitions, consumer groups and offsets — how do they fit together?',
    'How do you get at-least-once vs exactly-once processing?',
    'How does Kafka guarantee ordering, and what breaks it?',
    'How do you handle poison messages (retry topics, DLQ)?',
  ],
  Redis: [
    'What data structures does Redis offer and where did you use them?',
    'Cache-aside vs write-through caching; how do you handle invalidation?',
    'How do you implement a distributed lock or rate limiter with Redis?',
  ],
  'System design': [
    'Design a URL shortener (API, storage, scaling, caching).',
    'Design a notification service that sends email/SMS/push reliably.',
    'How would you scale a read-heavy REST API to 10× traffic?',
    'Design an order-processing flow with payments and inventory.',
  ],
  Behavioral: [
    'Walk me through the project you are most proud of — your role, the architecture, the outcome.',
    'Tell me about a production incident you handled.',
    'Describe a disagreement with a teammate and how you resolved it.',
    'Tell me about a time you had to learn a technology quickly.',
  ],
  HR: [
    'Why are you looking for a change?',
    'What are your salary expectations and notice period?',
    'Where do you see yourself in 3 years?',
    'Why do you want to join this company?',
  ],
};

export const CATEGORIES = Object.keys(QUESTION_BANK);

/** Categories always included regardless of the JD. */
const ALWAYS = ['Core Java', 'System design', 'Behavioral', 'HR'];
/** Category included when the job text mentions any of these keywords. */
const CATEGORY_KEYWORDS: Record<string, RegExp> = {
  'Spring Boot': /\bspring\b/i,
  Microservices: /\bmicro-?services?\b/i,
  SQL: /\bsql\b|postgres|mysql|oracle|database/i,
  Angular: /\bangular\b/i,
  Kafka: /\bkafka\b/i,
  Redis: /\bredis\b/i,
};

export function jobText(job: Pick<JobWithMatch, 'title' | 'description' | 'tags' | 'required_skills'> | null | undefined): string {
  if (!job) return '';
  return [job.title, job.description ?? '', ...(job.tags ?? []), ...(job.required_skills ?? [])].join('\n');
}

/** Topics for the job (all categories when no job text is available), plus checklist from missing skills. */
export function generatePrep(applicationId: string, job: JobWithMatch | null | undefined): PrepInput {
  const text = jobText(job);
  const cats = text ? CATEGORIES.filter((c) => ALWAYS.includes(c) || CATEGORY_KEYWORDS[c]?.test(text)) : CATEGORIES;
  const topics: PrepTopic[] = cats.flatMap((category) => QUESTION_BANK[category].map((question) => ({ category, question, done: false })));
  const missing = job?.match?.breakdown?.missing_skills ?? [];
  const checklist: PrepChecklistItem[] = missing.map((skill) => ({ skill, item: `Learn the basics of ${skill} and prepare one example of how you would use it`, done: false }));
  return { application_id: applicationId, job_id: job?.id ?? null, topics, checklist, progress: 0, generator: 'rules' };
}

/** Percentage (0..100, rounded) of done topics + checklist items. */
export function prepProgress(p: Pick<PrepInput, 'topics' | 'checklist'>): number {
  const all = [...p.topics, ...p.checklist];
  if (!all.length) return 0;
  return Math.round((100 * all.filter((x) => x.done).length) / all.length);
}

export function groupTopics(topics: PrepTopic[]): { category: string; items: { t: PrepTopic; index: number }[] }[] {
  const out = new Map<string, { t: PrepTopic; index: number }[]>();
  topics.forEach((t, index) => out.set(t.category, [...(out.get(t.category) ?? []), { t, index }]));
  return [...out].map(([category, items]) => ({ category, items }));
}
