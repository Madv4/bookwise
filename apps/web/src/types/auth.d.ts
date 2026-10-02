import type { DefaultSession } from 'next-auth';
declare module 'next-auth' {
  interface User {
    tenantId: string;
    role: 'ADMIN' | 'STAFF' | 'CUSTOMER';
  }
  interface Session {
    accessToken: string;
    user: DefaultSession['user'] & {
      id: string;
      tenantId: string;
      role: 'ADMIN' | 'STAFF' | 'CUSTOMER';
    };
  }
}
