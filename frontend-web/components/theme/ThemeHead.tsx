import { THEME_SCRIPT } from "./theme-store";
import { ThemeColor } from "./ThemeColor";

/**
 * Goes in the root layout's <head>: the script that puts a stored choice on
 * <html> before the first paint, and the browser bar colours (ThemeColor,
 * owned by React). The script is static markup, so it is part of the
 * prerendered shell and costs nothing per request.
 */
export function ThemeHead() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      <ThemeColor />
    </>
  );
}
