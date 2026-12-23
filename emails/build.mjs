// Builds the waitlist emails into emails/dist/: one HTML and one plain-text file each, ready to paste into
// Resend as templates. Run: node emails/build.mjs
//
// The copy was approved by Jake on 2026-12-22. Colours follow site/src/styles/global.css. Mail apps need
// tables and inline styles; the <style> block only adds dark mode and phone sizes where they are supported.
import { mkdirSync, writeFileSync } from 'node:fs';

// US law requires a postal address on marketing email.
const POSTAL_ADDRESS = '417 N Market St, Flatonia, TX 78941';
const UNSUBSCRIBE = '{{{RESEND_UNSUBSCRIBE_URL}}}'; // Resend swaps in each person's own link
const SITE = 'https://truthshepherd.com';
// Fill in at launch, from site/src/config.ts.
const APP_STORE_URL = '[App Store link]';
const PLAY_STORE_URL = '[Google Play link]';

const serif = "'Iowan Old Style', Palatino, Georgia, serif";
const sans = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const p = (html) => ({
  html: `<p class="text" style="margin:0 0 20px;color:#351b04;font:400 17px/1.6 ${sans}">${html}</p>`,
  text: html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g, '$2: $1')
    .replace(/<[^>]+>/g, ''),
});
const link = (href, label) =>
  `<a class="link" href="${href}" style="color:#5c6b45;font-weight:600;text-decoration:underline">${label}</a>`;
const verse = (words, reference) => ({
  html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0 32px"><tr>
<td class="verse" align="center" style="padding:28px 12px;border-top:1px solid #d8cab0;border-bottom:1px solid #d8cab0">
<p class="text" style="margin:0 0 10px;color:#351b04;font:400 23px/1.4 ${serif}">${words}</p>
<p class="muted" style="margin:0;color:#5f6a4d;font:400 15px/1.4 ${sans}">${reference}</p>
</td></tr></table>`,
  text: `${words}\n${reference}`,
});
const button = (href, label) => ({
  html: `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 12px"><tr>
<td class="button" bgcolor="#5c6b45" style="border-radius:999px"><a class="button-label" href="${href}" style="display:inline-block;padding:15px 28px;color:#faf9f6;font:600 16px/1.2 ${sans};text-decoration:none">${label}</a></td>
</tr></table>`,
  text: `${label}: ${href}`,
});
const gap = { html: '<div style="height:16px;line-height:16px">&nbsp;</div>', text: '' };
const signed = {
  html: `<p class="text" style="margin:28px 0 0;color:#351b04;font:italic 400 23px/1.3 ${serif}">Jake</p>`,
  text: 'Jake',
};

const emails = [
  {
    file: '1-welcome',
    subject: 'You’re on the list',
    preview: 'And a verse for today, while you wait.',
    body: [
      p('Hi,'),
      p('Thank you for signing up for Shepherd. I’ll email you the day it opens on iPhone and Android.'),
      p('Shepherd is a calm place to bring what’s weighing on you. You tell it what you’re carrying, and it gives you Scripture for it and a prayer to pray. If you want, other believers can pray for you too, without ever learning who you are.'),
      p('It isn’t ready yet, but this is, if today is heavy:'),
      verse('“Come to me, all you who labor and are heavily burdened, and I will give you rest.”', 'Matthew 11:28'),
      p('I’ll write twice more in the next week or so, to tell you why we’re building this and how it works. After that, you won’t hear from me until launch day.'),
      signed,
    ],
  },
  {
    file: '2-story',
    subject: 'The group text that started this',
    preview: 'One app on my phone brought me anxiety. One thread brought me peace.',
    body: [
      p('Hi,'),
      p('Last year I was added to a men’s text group. It was just real people carrying real burdens, pointing each other back to Scripture and praying for one another.'),
      p('Over time I noticed I was opening that thread more than my social media feeds. The feeds brought me anxiety. The thread brought me peace.'),
      verse('“Bear one another’s burdens, and so fulfill the law of Christ.”', 'Galatians 6:2'),
      p('Not everyone gets added to a thread like that. Shepherd is our attempt to build a quiet room for that same kind of peace.'),
      p(`The rest of the story is here: ${link(`${SITE}/why`, 'Why we built Shepherd')}`),
      p('If you have a group like that, who’s in it? Send one of them a text today and ask how you can pray for them.'),
      signed,
    ],
  },
  {
    file: '3-whats-inside',
    subject: 'When something is weighing on you',
    preview: 'The three parts of Shepherd, and what stays private.',
    body: [
      p('Hi,'),
      p('Here is what you’ll find when Shepherd opens.'),
      p('<strong>Refuge</strong> is for the burden you’re carrying right now. Say it out loud or type it, and you receive Scripture for it and a short prayer. AI helps match your burden to a passage and writes the prayer. The passages themselves are always the Bible’s own words, from the World English Bible.'),
      p('<strong>The Prayer Room</strong> is for when you don’t want to carry it alone. A few members can pray for you. They see a short summary you approve, never your name. You can also be one of the people who prays.'),
      p('<strong>The Wall</strong> is testimonies and encouragement from other believers, rooted in Scripture and moderated with care.'),
      p('What you share in Refuge is never sold and never used for ads. Voice notes are deleted once they’re turned into text.'),
      verse('“casting all your worries on him, because he cares for you.”', '1 Peter 5:7'),
      p('Is there something you hope Shepherd will help with, or something that would keep you from using it? Reply and tell me. I read every one.'),
      p('The next email you get from me will be the one that says it’s open.'),
      signed,
    ],
  },
  {
    file: '4-launch',
    subject: 'Shepherd is open',
    preview: 'You can download it today.',
    body: [
      p('Hi,'),
      p('You asked me to tell you when Shepherd was ready. It’s ready.'),
      button(APP_STORE_URL, 'Download for iPhone'),
      button(PLAY_STORE_URL, 'Get it on Google Play'),
      gap,
      p('A good first step is to open Refuge and tell it one thing that’s been weighing on you. You’ll have Scripture and a prayer for it in front of you.'),
      p('[One line on price, once it’s decided what members pay at launch.]'),
      p('If something doesn’t work, or doesn’t sit right with you, reply to this email and I’ll look at it.'),
      verse('“God is our refuge and strength, a very present help in trouble.”', 'Psalm 46:1'),
      p('Thank you for waiting.'),
      signed,
    ],
  },
];

const page = ({ subject, preview, body }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${subject}</title>
<style>
:root { color-scheme: light dark; }
@media (max-width: 480px) {
  .pad { padding-left: 24px !important; padding-right: 24px !important; }
  .headline { font-size: 32px !important; }
}
@media (max-width: 374px) {
  .headline { font-size: 27px !important; }
  .crook, .crook img { width: 90px !important; height: auto !important; }
}
@media (prefers-color-scheme: dark) {
  .page { background: #121812 !important; }
  .text { color: #f2eee3 !important; }
  .muted { color: #b9bfa8 !important; }
  .verse { border-color: #465443 !important; }
  .link { color: #e0b973 !important; }
  .button { background: #e0b973 !important; }
  .button-label { color: #212b1f !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#f7efe2">
<div style="display:none;max-height:0;overflow:hidden">${preview}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f7efe2" style="background:#f7efe2"><tr><td align="center">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td bgcolor="#212b1f" style="background:#212b1f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="pad" valign="bottom" style="padding:36px 12px 36px 40px">
<p style="margin:0 0 44px;font:700 19px/1.2 ${serif}"><a href="${SITE}" style="color:#e0b973;text-decoration:none">Shepherd</a></p>
<h1 class="headline" style="margin:0;color:#f2eee3;font:700 38px/1.15 ${serif}">${subject}</h1>
</td>
<td class="crook" width="120" valign="bottom" align="right" style="width:120px;padding:0;font-size:0;line-height:0"><img src="${SITE}/email/crook.png" width="120" height="200" alt="" style="display:block;border:0"></td>
</tr></table>
</td></tr>
<tr><td class="pad" style="padding:40px 40px 44px">
${body.map((b) => b.html).join('\n')}
</td></tr>
<tr><td class="pad" style="padding:0 40px 48px">
<p class="muted" style="margin:0 0 8px;color:#5f6a4d;font:400 14px/1.55 ${sans}">You’re getting this because you joined the waitlist at truthshepherd.com. <a class="link" href="${UNSUBSCRIBE}" style="color:#5c6b45;text-decoration:underline">Unsubscribe</a></p>
<p class="muted" style="margin:0;color:#5f6a4d;font:400 14px/1.55 ${sans}">Shepherd · ${POSTAL_ADDRESS}</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>
`;

const plain = ({ body }) =>
  `${body.map((b) => b.text).filter(Boolean).join('\n\n')}

--
You’re getting this because you joined the waitlist at truthshepherd.com.
Unsubscribe: ${UNSUBSCRIBE}
Shepherd · ${POSTAL_ADDRESS}
`;

const dist = new URL('./dist/', import.meta.url);
mkdirSync(dist, { recursive: true });
for (const email of emails) {
  writeFileSync(new URL(`${email.file}.html`, dist), page(email));
  writeFileSync(new URL(`${email.file}.txt`, dist), plain(email));
}
