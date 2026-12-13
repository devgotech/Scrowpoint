import * as React from "react";
import Link from "next/link";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The one button (R0, context_docs/17_ui_redesign.md).
 *
 * - primary:   ink pill, the single main action on a screen
 * - secondary: outlined pill, the quiet alternative next to it
 * - ghost:     no border, for toolbars and low-stakes actions
 * - danger:    for actions that delete, refuse or can't be undone
 * - link:      text with an underline, inside sentences
 *
 * Sizes: md (44px) is the default and meets the 44px tap target.
 * lg (52px) is for hero and checkout actions. sm (36px) is for dense
 * desktop-only UI such as admin tables; don't use it on phone layouts.
 *
 * Links that look like buttons use <ButtonLink>, never <Link><Button/></Link>
 * (a button inside a link is invalid and gives two tab stops).
 */
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-secondary font-semibold transition-[background-color,border-color,color,transform] duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // Hover darkens rather than turning orange: white on #FF5A25 is 2.9:1 (WCAG 1.4.3 needs 4.5:1).
        primary: "bg-ink text-surface hover:bg-ink/80",
        secondary: "border border-ink/45 bg-surface text-ink hover:border-ink/40 hover:bg-paper",
        ghost: "text-ink hover:bg-ink/5",
        danger: "bg-state-error-strong text-surface hover:bg-state-error-dark",
        link: "h-auto px-0 text-ink underline decoration-ink/25 underline-offset-4 hover:decoration-ink active:scale-100",
        // Older names, kept so existing screens keep working while they're redesigned.
        default: "bg-ink text-surface hover:bg-ink/80",
        outline: "border border-ink/45 bg-surface text-ink hover:border-ink/40 hover:bg-paper",
        destructive: "bg-state-error-strong text-surface hover:bg-state-error-dark",
        muted: "bg-surface-muted text-ink hover:bg-surface-muted-alt",
      },
      size: {
        sm: "h-9 px-4 text-sm",
        md: "h-11 px-5 text-sm",
        lg: "h-13 px-7 text-base",
        icon: "size-11",
        "icon-sm": "size-9",
        default: "h-11 px-5 text-sm",
      },
      block: {
        true: "w-full",
      },
    },
    compoundVariants: [{ variant: "link", className: "h-auto px-0" }],
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type Variant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
type Size = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

interface SharedProps {
  variant?: Variant;
  size?: Size;
  /** Stretch to the full width of the container. */
  block?: boolean;
  /** Shows a spinner, keeps the label for width, and blocks clicks. */
  loading?: boolean;
  /** Icon before the label. */
  leadingIcon?: React.ReactNode;
  /** Icon after the label (an arrow, usually). */
  trailingIcon?: React.ReactNode;
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    SharedProps {}

function resolveVariant(variant: SharedProps["variant"]): Variant {
  return variant ?? "primary";
}

function Content({
  loading,
  leadingIcon,
  trailingIcon,
  children,
}: Pick<SharedProps, "loading" | "leadingIcon" | "trailingIcon"> & { children?: React.ReactNode }) {
  return (
    <>
      {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : leadingIcon}
      {children}
      {!loading && trailingIcon}
    </>
  );
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, block, loading, leadingIcon, trailingIcon, disabled, type = "button", children, ...props },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant: resolveVariant(variant), size, block }), loading && "cursor-wait disabled:opacity-100", className)}
      {...props}
    >
      <Content loading={loading} leadingIcon={leadingIcon} trailingIcon={trailingIcon}>
        {children}
      </Content>
    </button>
  ),
);
Button.displayName = "Button";

export interface ButtonLinkProps
  extends Omit<React.ComponentProps<typeof Link>, "children">,
    Omit<SharedProps, "loading"> {
  children?: React.ReactNode;
  /** Renders a plain <a> for external links and opens them safely. */
  external?: boolean;
}

/** A link styled as a button: one element, one tab stop. */
const ButtonLink = React.forwardRef<HTMLAnchorElement, ButtonLinkProps>(
  ({ className, variant, size, block, leadingIcon, trailingIcon, external, href, children, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant: resolveVariant(variant), size, block }), className);
    const content = (
      <Content leadingIcon={leadingIcon} trailingIcon={trailingIcon}>
        {children}
      </Content>
    );
    if (external) {
      return (
        <a
          ref={ref}
          href={typeof href === "string" ? href : href.toString()}
          target="_blank"
          rel="noopener noreferrer"
          className={classes}
          {...(props as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
        >
          {content}
        </a>
      );
    }
    return (
      <Link ref={ref} href={href} className={classes} {...props}>
        {content}
      </Link>
    );
  },
);
ButtonLink.displayName = "ButtonLink";

export { Button, ButtonLink, buttonVariants };
