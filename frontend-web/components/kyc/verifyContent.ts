/**
 * Words for the ID check (/verify-identity and the phone link /kyc-handoff, R4), in the home page's voice
 * (components/home/homeContent.ts has the voice card): plain, short, second
 * person, sentence case. No vendor or compliance terms (context_docs/17
 * rule 3); "Smile ID" appears once, in small text. Errors are fixed sentences:
 * the provider's or the API's own text is never shown.
 */

export const VERIFY_COPY = {
  loading: {
    /** Neutral, so a verified or waiting account doesn't flash "Verify your ID". */
    title: "Your ID check",
    label: "Loading your ID check",
    unreachable: "We couldn't reach Scrowpoint. Check your connection. This page keeps trying.",
    retry: "Try again",
  },

  start: {
    title: "Verify your ID",
    lead: "We check your NIN or BVN and a quick selfie. It takes about two minutes.",
    action: "Verify my ID",
    actionBusy: "Opening the check…",
    actionPreparing: "Getting the check ready…",
    provider: "Smile ID runs the check for us.",
    phone: {
      title: "Use your phone instead",
      body: "A phone camera takes the clearest selfie. Scan the code with your phone and finish there. This page updates when you're done.",
      show: "Show QR code",
      showBusy: "Making a code…",
      qrAlt: "QR code that opens the ID check on your phone",
      expiresIn: (time: string) => `Works once. Expires in ${time}.`,
      cantScan: "Can't scan it?",
      openLink: "Open the link on your phone",
      waiting: "Waiting for your phone…",
      expired: "This code has expired.",
      newCode: "Show a new code",
      error: "We couldn't make a code for your phone. Try again.",
    },
    upload: {
      body: "Is the check not working for you? Upload a photo of your ID and a selfie, and our team will check them.",
      action: "Upload my ID instead",
    },
    test: {
      label: "Test result (staging only)",
      note: (result: string) =>
        `The check always returns this result: ${result}. Any ID number in the right format works. Hidden on the live site.`,
    },
  },

  details: {
    title: "Your ID details",
    lead: "Type them exactly as they are on your ID. Next, you'll take a quick selfie.",
    idType: "Type of ID",
    firstNames: "First name(s)",
    lastName: "Last name",
    dob: "Date of birth",
    testNumber: (n: string) => `Test number: ${n}`,
    back: "Back",
    submit: "Continue to selfie",
    submitBusy: "Opening…",
  },

  manual: {
    title: "Upload your ID",
    lead: "Someone on our team compares your ID with your selfie, usually within 48 hours. We'll email you the result.",
    idType: "Type of ID",
    idNumber: "ID number",
    idNumberPlaceholder: "As printed on your ID",
    idPhoto: "Photo of your ID",
    idPhotoHint: "The whole ID in the frame, no glare",
    selfie: "Selfie",
    selfieHint: "Your face clearly, no hat or glasses",
    back: "Back",
    submit: "Send for review",
    uploadingId: "Uploading your ID photo…",
    uploadingSelfie: "Uploading your selfie…",
    sending: "Sending…",
    tooLarge: "That photo is larger than 12 MB. Take it again at a lower resolution.",
    needNumber: "Enter the number printed on your ID.",
    needPhotos: "Add a photo of your ID and a selfie.",
    failed: "We couldn't send your photos. Check your connection and try again.",
  },

  waiting: {
    title: "We're checking your ID",
    body: "It usually takes a few minutes, or up to 48 hours if our team needs to look at it.",
    bodyInReview: "Someone on our team is looking at it. That can take up to 48 hours, and we'll email you the result.",
    leave: "You can leave this page. The result shows here when you come back.",
    locked: "Until then, you can't post gadgets for sale or withdraw money.",
  },

  failed: {
    title: "We couldn't verify your ID",
    lead: "It often works on a second try. Before you start again:",
    tips: [
      "Stand in good, even light, facing a window or a lamp.",
      "Take off glasses, a hat or anything covering your face.",
      "Keep the whole ID in the frame, with no glare on it.",
    ],
    action: "Try again",
  },

  verified: {
    title: "Your ID is verified",
    seller: "You can post gadgets for sale now. Buyers see that your ID is checked.",
    other: "Thanks. Your account now shows that your ID is checked.",
    phoneDone: "All done. You can go back to your computer.",
    toNext: "Continue",
    toPost: "Post a gadget",
    toMarket: "Go to the marketplace",
  },

  /** Read out by the page's one polite live region when the screen changes. */
  announce: {
    start: "Ready to verify your ID.",
    waiting: "We're checking your ID.",
    failed: "We couldn't verify your ID.",
    verified: "Your ID is verified.",
  },

  /** /kyc-handoff: the phone opens the QR link and swaps its one-time code for a session. */
  handoff: {
    opening: {
      title: "Opening your ID check",
      lead: "One moment. You'll finish the check on this phone.",
    },
    broken: {
      title: "This link didn't work",
      missing: "This link is missing its code. Scan the QR code on your computer again.",
      expired: "This link has expired or was already used. Show a new QR code on your computer and scan it again.",
      other: "We couldn't use this link. Show a new QR code on your computer and scan it again.",
    },
    retryable: {
      title: "We couldn't open your ID check",
      unreachable: "We couldn't reach Scrowpoint. Check your connection and try again.",
      tooMany: "Too many attempts. Please wait a minute and try again.",
      action: "Try again",
    },
  },

  errors: {
    notLoaded: "We couldn't open the ID check. Check your connection and try again.",
    cantStart: "We couldn't start the ID check right now. Try again in a few minutes, or upload your ID instead.",
    // No ID type we accept is switched on with our ID check provider, so
    // trying again won't help: the upload is the way through.
    autoCheckOff: "The automatic ID check isn't available at the moment, so please upload your ID and a selfie instead.",
    declined: "You chose not to share your details, so we couldn't check your ID.",
    stopped: "The ID check stopped before it finished. Try again, or upload your ID instead.",
  },
} as const;
