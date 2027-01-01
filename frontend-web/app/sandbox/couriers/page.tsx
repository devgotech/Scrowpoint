import { Suspense } from "react";
import { notFound } from "next/navigation";
import { CourierQueuePreview } from "./preview";

/**
 * Local preview of the admin courier problems screen with made-up problems,
 * one of each kind the backend raises. Development only: production builds
 * answer 404. ?state=on|empty|off|error|loading|resolve-error, ?open=1 opens
 * the first row, ?confirm=1 also opens "Mark dealt with".
 */
export default function CourierQueuePreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense>
      <CourierQueuePreview />
    </Suspense>
  );
}
