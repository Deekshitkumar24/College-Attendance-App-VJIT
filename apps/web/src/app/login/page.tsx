import { Suspense } from 'react';
import { LoginPortalClient } from './login-client';

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main id="main-content" className="mx-auto max-w-md px-4 py-14 text-slate-200">
          Loading sign-in portal…
        </main>
      }
    >
      <LoginPortalClient />
    </Suspense>
  );
}
