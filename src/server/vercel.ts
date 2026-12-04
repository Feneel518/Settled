// The /api function on Vercel.
import { attachDatabasePool } from '@vercel/functions';
import { createApi, services } from './api.ts';

// Lets Vercel close idle database connections before it puts an instance to sleep.
export default createApi(services({ onPool: attachDatabasePool }));
