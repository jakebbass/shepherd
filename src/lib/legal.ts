// Plain-language summaries shown in the app. The site (site/) publishes them at
// truthshepherd.com and reuses guidelinesSummary and healthConsent from here.
// Changing healthConsent in a way that matters? Raise healthConsent.version, and once that build is out,
// app_settings.health_consent_version to match, so members are asked again.
export const links = {
  terms: 'https://truthshepherd.com/terms',
  guidelines: 'https://truthshepherd.com/community-guidelines',
  privacy: 'https://truthshepherd.com/privacy',
  healthPrivacy: 'https://truthshepherd.com/consumer-health-data',
  supportEmail: 'support@truthshepherd.com',
};

export const guidelinesSummary = [
  'Speak with grace. No hurtful, hateful, sexual or threatening words.',
  'Keep it rooted in Scripture. A claim about God, faith or the Bible should be clearly supported by 2 to 3 passages, or it may be removed if reported.',
  'Protect each other. Never share anyone’s name, address or private story without their permission.',
  'No selling, spam or links to promote yourself.',
  'If someone may be in danger, call 911 or text 988 first, then report the post.',
  'Posts that break these rules are removed. Repeated breaks pause posting for 7 days, then end membership. Threats or sexual content end membership at once.',
];

export const healthConsent = {
  version: 2,
  title: 'Your burdens are sacred',
  intro:
    'When you use Refuge, you may share things about your health: worry, grief, sleep, a diagnosis, or thoughts of harming yourself. The laws of Washington, Nevada and other states call this consumer health data, and we only collect it with your clear permission.',
  points: [
    {
      heading: 'What we collect',
      body: 'Your voice note or typed words, the text of what you said, and the struggle it relates to (for example anxiety or grief).',
    },
    {
      heading: 'Why',
      body: 'Only to find Scripture and write a prayer for you, to check whether you may be in danger so we can show crisis help, and, if you choose, to ask other members to pray with a short summary you approve.',
    },
    {
      heading: 'Who processes it',
      body: 'OpenRouter passes your words to the AI services that do the work: OpenAI turns your voice into text and helps match Scripture, and Anthropic’s Claude checks for danger and writes the prayer. These AI services may run on Amazon, Google or Microsoft servers. Supabase stores it. They may use it only to provide this service to Shepherd, not to train AI. We never sell it or use it for ads.',
    },
    {
      heading: 'Your choices',
      body: 'Voice recordings are deleted after they are turned into text. You can withdraw this permission any time in Settings, and you can delete your account and its data. Saying no only turns off Refuge; the Wall and Prayer Room still work.',
    },
  ],
  agree: 'I agree',
  decline: 'Not now',
};
