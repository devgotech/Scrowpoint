# Listing details: what we collect and show (E6)

I audited the listing form on 9 Dec 2026 by reading the code and posting three test listings on staging. This doc describes what the form collects today and what it should collect, per type of gadget.

## What happens today

### Answers that are asked but thrown away
The sell form asks for these, but the publish call (`listingsApi.updateDraft` in `app/(protected)/seller/post-gadget/page.tsx`) doesn't send them. The `Listing` model (`core-backend/internal/db/models.go`) has nowhere to store them, and the listing page never shows them.

| Asked on the form | Saved? |
|---|---|
| RAM | No |
| Screen condition (flawless / scratches / replaced) | No |
| Face ID / Touch ID working | No |
| Carrier / network lock | No |
| iCloud / Google lock | No (it only blocks publishing when set to "locked") |

So a seller answers these questions and buyers never see the answers.

### One phone form for every gadget
The five categories (phone, laptop, tablet, watch, console) all get the same fields. A laptop is asked for an IMEI, Face ID and a carrier lock, and has nowhere to give its processor, RAM type or SSD size. A console has nowhere to say how many controllers come with it.

### Options too narrow for the Nigerian market
- **Brands:** only Apple, Samsung, Google, Sony, Dell, Lenovo, HP and Asus. Missing: Tecno, Infinix, itel, Xiaomi/Redmi, Oppo, Vivo, Realme, Nokia, Huawei, OnePlus, Motorola, Microsoft, Acer, MSI, Nintendo, and "Other".
- **Storage:** only 128GB to 2TB. Missing: 16GB, 32GB and 64GB, which are common on Tecno, Infinix and itel phones and older iPhones. Laptops also need 1.5TB and HDD sizes.
- **Condition:** only mint / good / fair on the sell form. "For parts" (`salvage`) exists in the backend and on the edit form, but not when posting.
- **Missing completely:** whether the gadget is **new (sealed), open box, foreign used ("tokunbo") or Nigerian used**. Buyers here ask this first.

### Everything starts pre-filled
Every answer above starts with a guess (Apple, 256GB, 8GB, mint, 97%, unlocked, flawless). That's covered in card E2.

## What we should collect

The rules:
- **Every fact starts empty.** Required facts block publishing. Where a seller may honestly not know, offer "Not sure".
- **The type of gadget decides the questions.** Choosing "Laptop" shows laptop fields, and so on.
- **Model comes from a list** (a gadget catalogue with search-as-you-type), with "My model isn't listed" as a way out. Picking a model can offer that model's real storage and colour options, but the seller still picks.
- **Each answer is stored as a fact the buyer sees on the listing page** and in the order record, so a mediator can check "as described" against it in a dispute.

### Every gadget

| Field | Type | Required | Why |
|---|---|---|---|
| Type | phone / laptop / tablet / watch / console / audio / camera / other | yes | Picks the questions below |
| Brand | list + Other | yes | |
| Model | catalogue search + "not listed" | yes | |
| Where it's from | new sealed / open box / foreign used (tokunbo) / Nigerian used | yes | The first question buyers ask |
| Condition | like new / good / fair / for parts | yes | Each with a one-line description and an example photo |
| Faults | checklist, or "no faults" | yes | Makes the seller say it; this is what disputes turn on |
| Repairs / replaced parts | none / screen / battery / back glass / other (text) | yes | |
| What's in the box | box, charger, cable, receipt, case, other | no | |
| Proof of purchase | receipt photo (private, shown to the buyer only after they pay) | no | Helps against stolen goods |
| Warranty left | none / until month+year | no | |
| Colour | text | no | |
| Notes | text, 500 characters | no | |

### Phones

| Field | Type | Required |
|---|---|---|
| IMEI | 15 digits, checked | yes |
| Storage | 16GB to 1TB | yes |
| RAM | 2GB to 24GB (Android) | Android only |
| Battery health | % (iPhone shows it in Settings) or "not shown on this phone" | yes |
| Screen | no marks / light scratches / cracked / replaced | yes |
| Face ID / Touch ID / fingerprint | works / doesn't / not on this phone | yes |
| Account lock | signed out of iCloud / Google (FRP) | yes; publishing is blocked if not |
| Network | unlocked / locked to (network) | yes |
| SIM | single / dual / eSIM | no |
| iPhone parts message | none / "unknown part" shown for screen, battery or camera | iPhone only |

### Laptops

| Field | Type | Required |
|---|---|---|
| Serial number | text | yes |
| Processor | text (catalogue suggests it) | yes |
| RAM | 4GB to 128GB | yes |
| Storage | size, SSD or HDD | yes |
| Screen size | inches | yes |
| Graphics | built-in / named card | no |
| Battery | cycle count, or "holds X hours" | yes |
| Keyboard | all keys work, layout (US/UK) | yes |
| Charger included | yes / no | yes |
| OS and activation lock | e.g. macOS signed out of Apple ID / Windows activated | yes |
| Year | number | no |

### Tablets
Same as phones. Add **Wi-Fi only or Wi-Fi + cellular**, and whether a pencil or keyboard is included.

### Watches
Size (mm), GPS or GPS + cellular, band included, battery health, and unpaired from the owner's phone (activation lock off).

### Consoles
Model and edition (for example PS5 disc / digital), storage, controllers included (number), whether the account is signed out, whether it's banned from playing online, and the cables included.

### Audio, cameras and other
Brand, model, condition, faults and what's in the box. For cameras also add the shutter count and the lens(es) included.

## How this is stored
- Keep the shared columns (brand, model, condition, price, storage, IMEI or serial).
- Add **`specs` (JSON)** for the facts that depend on the type of gadget. The backend checks it against a schema per category (required keys, allowed values), so the form and the API agree.
- Add **`origin`** (new / open box / foreign used / Nigerian used), **`faults`** (list) and **`repairs`** (list) as real fields, because filters and disputes use them.
- Orders keep a copy of the listing's facts as they were when the buyer paid (they may already; check), so a later edit can't change what was promised.

## Where it shows
- **Listing page:** a "Details" table per type, plus "Faults" and "Repairs" written plainly ("No faults reported", "Screen replaced"). Answers the seller marked "Not sure" are shown as such.
- **Marketplace filters:** where it's from, condition, storage, RAM and brand (with the longer brand list).
- **Mediator view of a dispute:** what the seller declared, next to what the buyer reports.

## Order of work
1. **Backend:** the `specs`, `origin`, `faults` and `repairs` fields with validation per category, and the longer brand, storage and condition lists. Existing listings keep working (empty specs).
2. **Sell and edit forms:** questions per category, nothing pre-filled, the model catalogue (start with a static list of common Nigerian-market models, then grow it).
3. **Listing page:** the Details, Faults and Repairs sections.
4. **Filters and the dispute view.**

The redesign of the form itself (steps, layout, photo checklist) is card R15. Build this before or together with R15, so the new layout is designed around the real fields.
