-- Seed: 4 built-in Reel themes + a demo project with topics. Safe to run after 0001_init.sql.

insert into themes (name, prompt, source, is_builtin) values
('Bold Type',
 'Large condensed sans-serif headlines in the brand primary colour on a solid dark ground. One idea per scene, words slam in with a short overshoot, emphasis words flip to the accent colour. Kinetic captions sit in the lower third, 2–4 words at a time. Hard cuts, no transitions longer than 150 ms. Logo bug bottom-right throughout.',
 'written', true),
('Clean Minimal',
 'Off-white ground, lots of air, a single serif display line per scene with a thin accent underline that draws in. Captions small and centred below. Slow 1.05× push-ins on any attached photo, 400 ms cross-dissolves between scenes. Calm, premium, no shake or glitch.',
 'written', true),
('Neon Night',
 'Near-black ground with a subtle grid; headline text in a bright gradient with a soft outer glow; numbers and keywords pulse once on entry. Fast whip-pan transitions, light lens flare sweep every scene change. Captions in a rounded pill with high contrast. Energetic, for tech and product topics.',
 'written', true),
('Paper Notes',
 'Warm paper texture, handwritten-style accent marks (circles, underlines, arrows) drawn on as the narration lands. Body text in a friendly humanist sans, headline in a marker script. Scenes change with a page-flip. Attached images appear as taped-on polaroids with a slight tilt. Personal, educational tone.',
 'written', true);

insert into projects (slug, name, tagline, website_url, default_cta, rules, instructions, visual_identity,
                      default_theme_id, approval_mode, auto_upload, posting_times, max_posts_per_day)
values (
  'demo-brand', 'Demo Brand', 'Design that gets you clients', 'https://example.com/audit',
  'Book a free 15-minute site audit — link in bio.',
  '# Demo Brand rules
- Voice: friendly, confident, no jargon.
- Never promise "guaranteed" results. Never say "cheap".
- Every Reel ends with the default CTA unless the topic says otherwise.',
  '{"common": "Audience: small business owners, 30–55, phone-first. Keep sentences short.",
    "draft": "Hook in the first 2 seconds. 4–7 scenes. 20–45 seconds of narration.",
    "video": "Brand colours only. Logo bottom-right. Captions always on."}',
  '{"primary_color": "#0F172A", "secondary_color": "#F59E0B", "font": "Inter"}',
  (select id from themes where name = 'Bold Type'),
  'manual', false, '["18:00"]', 2
);

insert into topics (project_id, title, description, priority, publish_at)
select p.id, t.title, t.description, t.priority::topic_priority, t.publish_at
from projects p, (values
  ('5 signs your website is costing you leads', 'keep it practical, end with the audit CTA', 'high',   null),
  ('Why we design mobile-first',                 'light humour welcome',                      'normal', (now() + interval '2 days')::timestamptz),
  ('How we pick a colour palette in 10 minutes', null,                                        'low',    null)
) as t(title, description, priority, publish_at)
where p.slug = 'demo-brand';
