# Redesign 13/12/2026: Linear-style office, Stripe-style public site

Approved by the owner on 13/12/2026. Visual layer only: no API, data, approval,
intake-freeze, notification or owner-session code changes.

## One token set
`app/orvanta-tokens.css` is the only palette source (CSS variables `--ov-*`).
The office stylesheet (`app/orvanta-linear.css`), the public site
(`components/public-site/stripe.css`), the public documents and login
(`app/orvanta-stripe-docs.css`) and the office dashboard module all read it.
To change the palette, edit only the palette block in that file.

Palette chosen by the owner: palette 1, Lagoon + Saffron (design-notes v2):

| Token | Hex | Use |
|---|---|---|
| --ov-night / --ov-frame | #172A2B | sidebar frame, night sections |
| --ov-frame-2 / -3 / -line | #1E3534 / #26403E / #2A4241 | frame hover / active / borders |
| --ov-canvas | #F2EFE8 | app canvas, page background |
| --ov-surface | #FAF8F3 | cards (no pure white) |
| --ov-surface-2 | #E7E2D8 | hover, zebra, inset |
| --ov-line / --ov-line-strong | #DDD7CB / #C9C2B4 | borders |
| --ov-text / --ov-text-2 | #22282B / #5E6468 | text (13.0 / 5.2 on canvas) |
| --ov-primary / hover / soft | #2E6B66 / #24564F / #D7E3DF | the one action color |
| --ov-accent / --ov-accent-text | #C98A3A / #855515 | saffron: graphics on light, text on dark |
| --ov-on-night / -2 | #E9E5DC / #A9B2AE | text on night |
| ok / warn / danger / idle | #2F7553 / #8C5E14 (mark #C98A3A) / #A9433B / #7E8784 | status, with soft fills #E1EEE6 / #F4EAD6 / #F5E2DF / #E9E7E1 |
| public ribbon | #172A2B → #24504C → #2E6B66 → #8FAE9F → #D9A85E | Stripe-style diagonal hero band |

Type: Noto Sans Arabic (Arabic) + Sora (Latin, figures), both self-hosted OFL.

## Office (Linear)
Dark green-black frame and sidebar wrapping an inset canvas; compact 34px nav
rows with key-cap indices; crisp 1px borders, no shadows; one status-chip rule;
calm live-office rooms (no desk "legs"); 120-200ms color transitions only;
prefers-reduced-motion removes them. KPI strip, needs-action first, stuck queue,
project to step to decision navigation and week-over-week note are unchanged.

## Public (Stripe)
Diagonal brand-gradient hero ribbon with slow drift (off under reduced motion),
copy and buttons on the dark end; content is visible by default (the
scroll-reveal gate and loader curtain are disabled, so nothing renders blank);
crisp cards with color-only hover; the privacy/terms documents get the same
ribbon and a surface sheet; /login's statement panel gets the ribbon. Text of
every public document is unchanged.
