"use client";

import { Fragment, useEffect, useRef } from "react";
import { SectionHeading } from "./parts";
import "./home-motion.css";

/**
 * The page's one type moment: the problem heading's words light up, one after
 * another, as the heading scrolls up the screen, and dim again on the way back
 * (scrubbed to the scroll, inside its own section; nothing is pinned).
 *
 * The heading is plain text in the HTML at full contrast, and stays that way
 * without script and under reduced motion: only the script arms it
 * (data-armed), and only when motion is allowed. Words not yet reached dim to
 * ink at 50% (3.4:1 on the paper, above the 3:1 large text needs). The words
 * are inline spans with the spaces between them kept as text, so the heading's
 * accessible text is exactly the sentence and never changes.
 */

/** The heading starts lighting when its top reaches this share of the screen height... */
const START = 0.82;
/** ...and is fully lit when its top reaches this one. */
const END = 0.38;

function Words({ text, from }: { text: string; from: number }) {
  return text.split(" ").map((word, index) => (
    <Fragment key={index}>
      {index > 0 && " "}
      <span data-word={from + index}>{word}</span>
    </Fragment>
  ));
}

export function LightUpHeading({
  id,
  heading,
  lead,
  className,
}: {
  id: string;
  heading: string;
  lead: string;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const first = heading.split(" ").length;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const words = Array.from(root.querySelectorAll<HTMLElement>("[data-word]"));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let near = false;
    let lit = -1;

    const draw = () => {
      frame = 0;
      const height = window.innerHeight;
      const top = root.getBoundingClientRect().top;
      const progress = Math.max(0, Math.min(1, (height * START - top) / (height * (START - END))));
      // The first word lights as soon as the heading starts moving up; the last when progress reaches 1.
      const count = progress <= 0 ? 0 : Math.ceil(progress * words.length);
      if (count === lit) return;
      lit = count;
      words.forEach((word, index) => {
        if (index < count) word.setAttribute("data-lit", "");
        else word.removeAttribute("data-lit");
      });
    };
    const request = () => {
      if (!frame && near) frame = requestAnimationFrame(draw);
    };

    // Read the scroll only while the heading is near the screen.
    const observer = new IntersectionObserver(
      (entries) => {
        near = entries[entries.length - 1]!.isIntersecting;
        request();
      },
      { rootMargin: "200px 0px" },
    );

    /** Motion allowed: watch the scroll and dim the words not yet reached. */
    const arm = () => {
      lit = -1;
      draw();
      root.setAttribute("data-armed", "");
      observer.observe(root);
      window.addEventListener("scroll", request, { passive: true });
      window.addEventListener("resize", request);
    };
    /** Reduced motion: no listeners, no work, every word at full colour. */
    const disarm = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      near = false;
      observer.disconnect();
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
      root.removeAttribute("data-armed");
    };
    // Only the media-query listener stays on, so the heading re-arms if the setting changes.
    const onMotion = () => (still.matches ? disarm() : arm());
    still.addEventListener("change", onMotion);
    if (!still.matches) arm();

    return () => {
      disarm();
      still.removeEventListener("change", onMotion);
    };
  }, []);

  return (
    <div ref={rootRef} className="lightup">
      <SectionHeading id={id} lead={<Words text={lead} from={first} />} className={className}>
        <Words text={heading} from={0} />
      </SectionHeading>
    </div>
  );
}
