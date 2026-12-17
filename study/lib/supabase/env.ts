// Supabase settings. All are required; a missing value is a configuration
// error, not a reason to degrade. Next.js inlines NEXT_PUBLIC_ variables only
// when they are read by their full name, so each one is read explicitly.

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} must be set (see .env.local.example)`);
  return value;
}

export function supabaseUrl(): string {
  return required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
}

export function supabaseAnonKey(): string {
  return required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function supabaseServiceRoleKey(): string {
  return required("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY);
}
