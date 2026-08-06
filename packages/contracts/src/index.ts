/** Shared contracts between the web application, API and worker. */
export interface HealthCheckResponse {
  status: 'ok';
  service: string;
}

export * from './calendar.js';
export * from './documents.js';
export * from './payments.js';
export * from './whatsapp.js';
export * from './whatsapp-safety.js';
