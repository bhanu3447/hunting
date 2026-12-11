// Clearly fake DEMO data for mock mode. No real people, companies or personal data.
import type { Job, Preferences, Profile } from './types';
import { DEFAULT_PREFS } from './types';

export const DEMO_PROFILE: Profile = {
  full_name: 'Demo User',
  headline: 'Backend developer (demo profile)',
  location: 'India',
  years_experience: 3,
  notice_period_days: 30,
  skills: ['Java', 'Spring Boot', 'Microservices', 'REST', 'SQL', 'Kafka', 'Angular', 'Git'],
  summary: 'This is demo data. Sign in with Supabase to use your own profile.',
};

export const DEMO_PREFS: Preferences = {
  ...DEFAULT_PREFS,
  target_roles: ['java developer', 'backend engineer'],
  excluded_keywords: ['blockchain'],
};

type Seed = Pick<Job, 'source' | 'company_name' | 'title' | 'description' | 'location'> & Partial<Job> & { daysAgo: number };

const SEEDS: Seed[] = [
  { source: 'remotive', company_name: 'Demo Alpha Labs (DEMO)', title: 'Senior Java Developer', location: 'Remote — India', daysAgo: 0, tags: ['java', 'spring boot'],
    description: 'Fully remote. India payroll via Deel. Full-time. 3-6 years of Java, Spring Boot, microservices, Kafka and SQL. Health insurance and paid leave.' },
  { source: 'greenhouse', company_name: 'Demo Beta Systems (DEMO)', title: 'Backend Engineer (Java)', location: 'Remote', daysAgo: 0,
    description: 'Remote-first team. Permanent role. 2+ years experience with Java 17, Spring, REST APIs, PostgreSQL, Docker and Kubernetes. Employer of record available.' },
  { source: 'remoteok', company_name: 'Demo Gamma Inc (DEMO)', title: 'Java Engineer', location: 'USA', daysAgo: 1,
    description: 'Remote, US only. Must be authorized to work in the US. 4+ years Java and Spring Boot. Full time.' },
  { source: 'lever', company_name: 'Demo Delta Tech (DEMO)', title: 'Full Stack Developer', location: 'Bengaluru', daysAgo: 1,
    description: 'Hybrid, 3 days in office. 2-4 years with Angular, TypeScript, Java and Spring Boot. Full-time. Provident fund, gratuity, medical insurance.' },
  { source: 'arbeitnow', company_name: 'Demo Epsilon GmbH (DEMO)', title: 'Software Engineer', location: 'Berlin', daysAgo: 2,
    description: 'On-site in Berlin, relocation required. 5+ years Python and Go (golang). Permanent.' },
  { source: 'weworkremotely', company_name: 'Demo Zeta Co (DEMO)', title: 'Java Developer (Contract)', location: 'Anywhere', daysAgo: 2,
    description: 'Remote. Contractor only, B2B contract, 6 months. Java, Spring Boot, AWS. 3 years.' },
  { source: 'ashby', company_name: 'Demo Eta Health (DEMO)', title: 'Backend Developer', location: 'Remote — APAC', daysAgo: 3,
    description: 'Remote in APAC. Full time. Java, Spring Boot, Redis, Kafka, reactive (WebFlux). 3-5 yrs. Immediate joiners preferred. Laptop provided, paid time off.' },
  { source: 'remotive', company_name: 'Demo Theta Finance (DEMO)', title: 'Senior Backend Engineer', location: 'Remote', daysAgo: 4,
    description: 'Remote. Full-time. 8+ years of Java, Kafka and microservices at scale. Blockchain experience a plus.' },
  { source: 'remoteok', company_name: 'Demo Iota Studio (DEMO)', title: 'Frontend Developer', location: 'Remote', daysAgo: 5,
    description: 'Remote. React, TypeScript, CSS, HTML. 2 years. Freelance.' },
  { source: 'greenhouse', company_name: 'Demo Kappa Retail (DEMO)', title: 'Java Developer', location: 'Remote — India', daysAgo: 6,
    description: 'Work from home anywhere in India. Indian payroll. Full-time permanent. Java 11, Spring MVC, Hibernate, MySQL, JUnit, Jenkins. 2 to 5 years. PF and health insurance.' },
  { source: 'lever', company_name: 'Demo Lambda Jobs (DEMO)', title: 'Java Developer — Work From Home', location: 'Remote', daysAgo: 7,
    description: 'Remote. Pay a registration fee to apply. Java.' },
  { source: 'arbeitnow', company_name: 'Demo Mu Cloud (DEMO)', title: 'Platform Engineer', location: 'Remote — EU', daysAgo: 9,
    description: 'Remote, EU only. Kubernetes, Docker, AWS, Go. 3+ years. Full time.' },
];

const DAY = 86_400_000;

export function demoJobs(now = Date.now()): Job[] {
  return SEEDS.map((s, i) => {
    const at = new Date(now - s.daysAgo * DAY - i * 60_000).toISOString();
    const { daysAgo: _d, ...rest } = s;
    void _d;
    return {
      id: `demo-job-${i + 1}`,
      source_job_id: `demo-${i + 1}`,
      dedup_key: `demo-${i + 1}`,
      company_website: null,
      required_skills: [],
      min_experience: null,
      max_experience: null,
      salary_min: null,
      salary_max: null,
      salary_currency: null,
      remote_status: 'unknown',
      india_eligibility: 'unknown',
      employment_type: 'unknown',
      payroll_type: 'unknown',
      posted_at: at,
      apply_url: `https://example.com/demo-job-${i + 1}`,
      tags: [],
      is_expired: false,
      discovered_at: at,
      last_verified_at: at,
      ...rest,
    };
  });
}
