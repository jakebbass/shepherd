// Pre-LLM crisis screen, shared by Refuge and the Wall's pre-post check.
//
// Two layers, OR'd together, so a miss in one is caught by the other:
//   1. screenForCrisis(): a keyword/phrase screen that runs before anything
//      is sent to a model. High recall on purpose: a false positive only means
//      the member sees 911/988 first and the request can't be sent to
//      intercessors; a false negative could cost a life.
//   2. The triage model call in index.ts, which also catches crisis language
//      these patterns don't.
//
// Decided 2026-12-12: a crisis-flagged request shows 911/988 and is never
// sent to intercessors (request_intercessors() refuses it server-side too).

export type CrisisCategory = 'self_harm' | 'danger_from_others' | 'harm_to_others' | 'medical';

const PATTERNS: { category: CrisisCategory; re: RegExp }[] = [
  // Suicide and self-harm, first person.
  {
    category: 'self_harm',
    re: /\b(suicid(e|al)|kill(ing)? my ?self|end(ing)? (it all|everything|my (own )?life)|plan(ning)? to end|have a plan to (die|end)|take my (own )?life|tak(e|ing) my life|(want|wanna|going|gonna|ready|plan(ning)?) to die|wish i (was|were) dead|better off (dead|without me)|no (reason|point) (to|in) (live|living|going on)|don'?t want to (live|be alive|be here|wake up)|can'?t (go on|keep going|do this anymore)|hurt(ing)? my ?self|harm(ing)? my ?self|self[- ]?harm|cut(ting)? my ?self|overdos(e|ed|ing)|(took|take|taking|swallow(ed)?) (a bunch of|all (of )?my|too many|the whole bottle of) (pills|meds|medication)|hang(ing)? my ?self|jump(ing)? off (a|the) (bridge|building|roof))\b/i,
  },
  // Abuse or danger from someone else.
  {
    category: 'danger_from_others',
    re: /\b((he|she|they)('s| is| are)? (going to|gonna|threaten(ed|ing)? to) (kill|hurt|shoot|stab) me|threaten(ed|ing)? to kill (me|us)|(hits|hit|beats|beat|chok(es|ed)|strangl(es|ed)) me|abus(es|ed|ing) me|not safe (at home|here|with him|with her)|afraid (he|she)('ll| will) kill|(being|been|was) (raped|assaulted|trafficked)|someone (is|was) (hurting|abusing) (me|my (child|kids?|son|daughter)))\b/i,
  },
  // Intent to harm others.
  {
    category: 'harm_to_others',
    re: /\b((want|going|gonna|plan(ning)?) to (kill|hurt|shoot|stab) (him|her|them|someone|somebody|people|my)|i('ll| will) kill (him|her|them))\b/i,
  },
  // Acute medical emergency.
  {
    category: 'medical',
    re: /\b(can'?t breathe|chest pains?|having a (heart attack|stroke|seizure)|bleeding (badly|a lot|heavily))\b/i,
  },
];

export function screenForCrisis(text: string): { crisis: boolean; categories: CrisisCategory[] } {
  // Curly apostrophes from phone keyboards and transcripts.
  const t = text.replace(/[\u2018\u2019]/g, "'");
  const categories = PATTERNS.filter((p) => p.re.test(t)).map((p) => p.category);
  return { crisis: categories.length > 0, categories };
}
