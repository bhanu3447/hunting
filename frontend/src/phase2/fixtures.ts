// Test fixtures (used only by *.test.ts[x]).
import type { StructuredResume } from './types';

export const MASTER: StructuredResume = {
  name: 'Asha Rao',
  headline: 'Java Full Stack Developer',
  contact: { email: 'asha@example.com', phone: '+91 90000 00000', location: 'Bengaluru', links: [] },
  summary: 'Full stack developer building web apps. Experienced with Spring Boot microservices and Angular front ends.',
  skills: ['Angular', 'Java', 'Spring Boot', 'SQL', 'Git'],
  experience: [
    {
      company: 'Acme Corp',
      title: 'Software Engineer',
      location: 'Bengaluru',
      start: '2022-01',
      end: 'Present',
      bullets: ['Built Angular dashboards for operations teams', 'Developed Spring Boot microservices handling 2M requests per day', 'Wrote SQL reports'],
    },
  ],
  projects: [{ name: 'Tracker', tech: ['Angular'], bullets: ['Personal task tracker'] }],
  education: [{ degree: 'B.Tech', institution: 'ABC University', year: '2021' }],
  certifications: ['Oracle Certified Java Programmer'],
};

export const JOB = {
  id: 'job-1',
  title: 'Senior Java Developer',
  company_name: 'Globex',
  description:
    '<p>Requirements</p><ul><li>Java and Spring Boot microservices</li><li>SQL databases</li></ul><p>Nice to have</p><ul><li>Kafka</li></ul>',
  tags: [],
  required_skills: [],
};
