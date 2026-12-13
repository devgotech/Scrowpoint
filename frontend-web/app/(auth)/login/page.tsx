import { AuthForm } from "@/components/auth/AuthForm";

/** Sign in. The frame (logo, footer) comes from app/(auth)/layout.tsx. */
export default function LoginPage() {
  return <AuthForm mode="login" />;
}
