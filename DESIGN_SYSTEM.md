# KURO SNS Design System

## Product direction
KURO SNS uses a clean, calm, modern social-platform visual language. The interface should make posting, direct conversation, communities, discovery, and notifications feel like parts of one product rather than separate tools.

## Layout
- Desktop: persistent left navigation, a centered content column, and an optional contextual right rail. Keep the feed between roughly 680 and 760 px wide.
- Mobile: use the dedicated mobile frontend and its bottom navigation. Keep the feed full-width, use a floating compose action above the bottom navigation, and respect safe-area insets.
- Chat: desktop uses a conversation list beside the active conversation. Mobile moves between list and conversation views instead of compressing both into narrow columns.
- Community: keep community/channel selection separate from the active message pane on narrow screens.

## Visual tokens
| Token | Light | Dark |
|---|---|---|
| Accent | #5146E5 | #A29DFF |
| Accent solid | #5146E5 | #625CE0 |
| Accent soft | #EFEEFF | #2B2948 |
| Background | #F5F6FA | #11121B |
| Surface | #FFFFFF | #1B1D2A |
| Text | #19192D | #F0F1FA |
| Muted | #73738A | #A6A9BF |
| Border | #E7E8F0 | #35374B |

## Component rules
- Use one button system, one input/search system, one focus treatment, and consistent 10–18 px corner radii.
- Use the accent color for active navigation, primary actions, and focused states; do not paint every surface with accent color.
- Feed posts, stories, chat panes, profile panels, settings, and dialogs use the same surface and border tokens.
- Keep touch targets comfortably usable; mobile navigation items and icon actions should be at least about 40–44 px.
- Context menus must remain inside the viewport and should have the same surface, border, and shadow treatment as dialogs.
- Keep animations short and subtle. Respect prefers-reduced-motion.
- Dark mode must use explicit background, surface, border, and text colors. Do not invert the entire page or invert user media.

## Implementation notes
- `assets/kuro-design-system.css` is the shared override layer loaded by both frontends.
- `index.html` remains the desktop/regular web entry; `mobile/index.html` remains the dedicated mobile/PWA entry.
- Keep product behavior and API/data logic in the existing application code. UI work should not change message, account, storage, or retention behavior.
