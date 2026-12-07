import type { ComponentType } from "react";
import {
  IconBrandFacebook,
  IconBrandInstagram,
  IconBrandLinkedin,
  IconBrandTiktok,
  IconBrandWhatsapp,
  IconBrandX,
} from "@tabler/icons-react";

export interface SocialLink {
  label: string;
  /** Leave empty until the account exists; the icon then shows but doesn't link anywhere. */
  url: string;
  icon: ComponentType<{ className?: string; stroke?: number }>;
}

/**
 * Scrowpoint's social accounts, in the order they appear. Paste each profile
 * URL here when the account is ready; every footer that lists socials reads
 * from this one list.
 */
export const SOCIAL_LINKS: SocialLink[] = [
  { label: "Instagram", url: "", icon: IconBrandInstagram },
  { label: "X", url: "", icon: IconBrandX },
  { label: "TikTok", url: "", icon: IconBrandTiktok },
  { label: "WhatsApp", url: "", icon: IconBrandWhatsapp },
  { label: "LinkedIn", url: "", icon: IconBrandLinkedin },
  { label: "Facebook", url: "", icon: IconBrandFacebook },
];
