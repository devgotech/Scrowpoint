# Sell form, photo step: one photo at a time

Status: approved by the owner, 19 Dec 2026 (five photos required, video optional but rewarded).

## Why

The photo step shows five photo slots, an extra-photos section, warnings and a video box on one screen. It feels heavy, the seller can't always see the private IMEI photo they added, and the video looks separate from the listing, so few sellers are likely to add one. Sellers should always know the one thing to do next and see what they've added.

## Approaches

- **A. One photo at a time (chosen by the owner, 19 Dec 2026).** Hardest to get wrong; more taps.
- B. Add everything at once. Fastest; easiest to miss a photo or make an IMEI public.
- C. Short checklist. Least work; still shows everything at once.

## What the seller sees (step 3 of 4, "Photos")

1. **Guided photos:** Front, Back, Screen on, then Ports (Strap/sensor for wearables). Each screen has an outline drawing, one line of advice, "Take photo", "Choose from gallery" and "Do this later". After a photo is picked they see it with "Next" and "Try another photo"; it uploads in the background.
2. **Private number photo:** the IMEI or serial photo, chosen per category as today. It shows large, beside the number typed in step 1, with "Do the two numbers match?": "Yes, they match", "Retake photo", "Fix the number". "Fix the number" edits it there, with the same checks as step 1. It says who can see the photo. It can be left for later, but not published without.
3. **Review:** the cover, then the video tile, then the other photos. Tap a photo to replace, remove or make it the cover. One "More" tile adds extra photos (several at once). Photos left for later show here as tiles still to add.
4. **Video:** "Show it working", optional. The recorder is redrawn with far less text: two opening screens (before you film; the four things to show), a 3-second countdown, then one prompt at a time that changes only when the seller taps Next. 30 to 90 seconds, one take with no pause (a cut would let someone swap the gadget), a ring that fills to 90 seconds, and "Record again" or "Use this video".

Returning to this step with photos already added opens the review, not photo 1.

## New rule: five photos to publish

- Front, back, screen on, ports (strap/sensor for wearables) and the private IMEI or serial photo. The server checks for at least four listing photos and the private photo; it doesn't know which photo shows what.
- For a gadget that won't switch on ("for parts"), the screen photo is of the dead screen and the number photo can be the box, SIM tray or sticker. The advice on those screens says so.
- Listings already live stay up. Publishing needs the five; unpublishing and republishing an older listing doesn't change.
- At most 10 listing photos, as before. The private photo isn't counted.

## Rules that don't change

- The IMEI or serial photo stays in private storage: the seller, the buyer after paying, admins and the order's mediators.
- Videos are recorded on the site with the code and date, 30 to 90 seconds, never picked from the gallery.
- Photos are still resized and their location data removed.

## What buyers see

The listing gallery puts the video second, right after the cover. Today it is last in the strip. The marketplace gets a "Has video" filter. The first thing shown stays the cover photo.

## Fixes included

- **Blank IMEI preview.** Likely cause: the link lasts 5 minutes and the page hides the picture when it fails. Reproduce first, then ask for a new link, and show a "Show photo again" button if that fails too. Never leave a blank box.

## Not included

- Reading the IMEI from the photo automatically: the owner decided against it; the seller compares the two numbers.
- Outlines drawn over a live camera.
- Adding photos after publishing (its own job: add only, never remove or replace).
- Requiring the video: it must be recorded live on the site, which is hard for someone selling their only phone.
- Lifting listings with a video in the marketplace order (later, kept small).

## Parts

- `PhotosStep.tsx` splits into the guided screens, the number check and the review.
- `usePostGadget.ts` keeps the uploads; it gains the current photo, skips, link refresh and cover order (the API already has a reorder route; check that the order survives a restart).
- `ListingVideoField.tsx` gets a tile form; the edit page keeps its current one.
- `ListingGallery.tsx` moves the video to second.

## Checks before staging

- Phone (375px), tablet and desktop; light and dark; keyboard and screen reader.
- All categories; leave photos for later and try to publish; failed upload and retry; reload part-way; a draft started before this change.
- The IMEI photo never appears in a public listing response.
- The owner sees the real screens before anything goes to staging.
