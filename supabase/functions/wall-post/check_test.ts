// deno test supabase/functions/wall-post/
import { assertEquals } from 'jsr:@std/assert@1';

import { screenForCrisis } from '../_shared/crisis.ts';
import { decide, refusalMessage, ruleCheck } from './check.ts';

Deno.test('testimony, Scripture and struggle words pass the word list', () => {
  for (const t of [
    'After 10 years of porn addiction, God set me free. Lust no longer rules me. (1 Corinthians 10:13)',
    'Romans 8:28-39 carried me through 2019. In 2021 He healed our marriage after the affair.',
    'I graduated cum laude after failing twice. Before the cock crows, Peter denied Him three times.',
    'Hell had no hold on me. My friend sent us money on Venmo the day rent was due!',
    'Call me at the end of the day, Lord, and I will answer.',
    'Breast cancer took my mother; God carried us through the chemo.',
  ]) {
    assertEquals(ruleCheck(t), null, t);
  }
});

Deno.test('clear rule breaks are refused by kind', () => {
  assertEquals(ruleCheck('Read more at https://example.com/blog'), 'link');
  assertEquals(ruleCheck('my ministry site is graceflow.org'), 'link');
  assertEquals(ruleCheck('text me at (555) 123-4567'), 'contact');
  assertEquals(ruleCheck('email me: sam@example.com'), 'contact');
  assertEquals(ruleCheck('DM me on insta'), 'contact');
  assertEquals(ruleCheck('this is bullshit'), 'profanity');
  assertEquals(ruleCheck('send nudes'), 'sexual');
});

Deno.test('refusal message names what to remove', () => {
  assertEquals(refusalMessage('link'), "This post can't be shared as written. Please remove the link and try again.");
});

Deno.test('decide: self-harm is held with care, never refused', () => {
  assertEquals(decide(true, { verdict: 'refuse', reason: 'threat', self_harm: false }), { verdict: 'self_harm', why: 'crisis_screen' });
  assertEquals(decide(false, { verdict: 'clear', reason: 'none', self_harm: true }), { verdict: 'self_harm', why: 'model_self_harm' });
  assertEquals(screenForCrisis("I don't want to live anymore").crisis, true);
});

Deno.test('decide: model unreachable holds the post', () => {
  assertEquals(decide(false, null), { verdict: 'review', why: 'check_unavailable' });
});

Deno.test('decide: refusals only for reasons we can name', () => {
  assertEquals(decide(false, { verdict: 'refuse', reason: 'spam', self_harm: false }), { refuse: 'spam' });
  assertEquals(decide(false, { verdict: 'refuse', reason: 'harassment', self_harm: false }), { refuse: 'hateful' });
  assertEquals(decide(false, { verdict: 'refuse', reason: 'other', self_harm: false }), { verdict: 'review', why: 'model_other' });
  assertEquals(decide(false, { verdict: 'review', reason: 'private_info', self_harm: false }), { verdict: 'review', why: 'model_private_info' });
  assertEquals(decide(false, { verdict: 'clear', reason: 'none', self_harm: false }), { verdict: 'clear', why: 'clear' });
});
