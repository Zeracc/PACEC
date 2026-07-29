/** Shared contracts between the web application, API and worker. */
export interface HealthCheckResponse {
  status: 'ok';
  service: string;
}

export * from './whatsapp.js';
