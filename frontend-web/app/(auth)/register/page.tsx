import { AuthForm } from "@/components/auth/AuthForm";

/** Create an account. The frame (logo, footer) comes from app/(auth)/layout.tsx. */
export default function RegisterPage() {
  return <AuthForm mode="register" />;
}
