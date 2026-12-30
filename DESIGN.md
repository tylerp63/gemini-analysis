---
name: Setpoint Film
description: Volleyball film and stats in one place, for club and high school coaches.
colors:
  signal-orange: "#d2450c"
  signal-orange-press: "#ad3706"
  signal-orange-tint: "#fff0e8"
  signal-orange-line: "#f3b596"
  navy: "#0f1a30"
  navy-raised: "#1b2945"
  on-navy-muted: "#b9c4d8"
  ground: "#ffffff"
  ground-cool: "#f5f7fa"
  ground-deep: "#e9edf3"
  line: "#e0e5ed"
  line-strong: "#c4ccd9"
  control-line: "#808ca0"
  ink-body: "#3f4b62"
  ink-quiet: "#5a6579"
  first-team-teal: "#008c84"
  first-team-tint: "#e2f3f1"
  second-team-crimson: "#b01445"
  second-team-tint: "#fae7ed"
  danger: "#b3261e"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "3.875rem"
    fontWeight: 750
    lineHeight: 1.04
    letterSpacing: "-0.038em"
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  body-app:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
rounded:
  s: "6px"
  m: "8px"
  l: "12px"
components:
  button-primary:
    backgroundColor: "{colors.signal-orange}"
    textColor: "{colors.ground}"
    rounded: "{rounded.m}"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.signal-orange-press}"
  button-secondary:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.navy}"
    rounded: "{rounded.m}"
    height: "40px"
  input:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.navy}"
    rounded: "{rounded.m}"
    height: "40px"
  score-tile:
    backgroundColor: "{colors.navy}"
    textColor: "{colors.ground}"
    rounded: "5px"
---

# Design System: Setpoint Film

## Overview

**Creative North Star: "The Assistant Coach's Laptop"**

A clean, white sports-software page. It should feel familiar to anyone who has used a big film tool, and be better finished than they expect. The film is the brightest, busiest thing on any screen, so everything around it stays flat, quiet and exactly aligned.

Quality comes from working parts, not decoration. The front page runs the real product on a sample match. The film room keeps the video on screen in every view, because every number in it leads back to a play.

**Key Characteristics:**

- White and cool grey surfaces, navy ink and bars, one orange for action.
- Two team colors that mean a team and nothing else.
- Tabular figures everywhere a number appears.
- Hairlines and spacing divide content; boxes are for things that are objects.

## Colors

Cool white, navy and one hot orange, with a teal and crimson pair reserved for the two teams.

### Primary

- **Signal Orange** (#d2450c): the main action, the selected tab or number, focus rings and the brand mark. Its tint (#fff0e8) fills selected choices and active notices.

### Secondary

- **First Team Teal** (#008c84) and **Second Team Crimson** (#b01445): marks, dots, chart strokes and point badges for each team. The pair passes color-vision separation checks on white. Badge backgrounds use a darker teal (#00756e) so white text stays readable.

### Neutral

- **Navy** (#0f1a30): text, the film room's top bar, score tiles, the closing band.
- **Body Ink** (#3f4b62) and **Quiet Ink** (#5a6579): supporting text and secondary labels, both above 4.5:1 on every light ground.
- **Ground**, **Cool Ground**, **Deep Ground** (#ffffff, #f5f7fa, #e9edf3): page, bands and row heads, hover and tracks.
- **Lines** (#e0e5ed, #c4ccd9, #808ca0): row rules, section and panel edges, control borders.

### Named Rules

**The Team Color Rule.** Teal and crimson always mean a team. Never use them for success, failure or decoration. Win or lose is shown by shape: arrow scored, ring stayed in play, cross was an error.

**The Ink Rule.** Text is ink, never team color. A colored dot beside a name carries the team.

## Typography

**All text:** Inter, self-hosted variable font with a system-ui fallback. One family, separated by weight and size.

### Hierarchy

- **Display** (750, 3.875rem, 1.04, -0.038em): the front page headline only. Drops to 3rem and 2.5rem.
- **Headline** (700, 2.5rem, 1.12, -0.03em): front page sections. 2rem on phones.
- **Title** (650, 1.125rem, 1.3): film room view titles.
- **Body** (400, 1rem, 1.55): front page. The film room uses 0.9375rem at 1.45.
- **Label** (600, 0.8125rem): column heads, rally heads, chart keys.

### Named Rules

**The Tabular Rule.** Every score, clock and stat uses tabular figures. Hitting percentage is written the way coaches write it: .667, −1.000, or a dash with no attempts.

## Layout

The front page is a 1280px column with 2.5rem gutters and 6.5rem between sections, using two-column splits that fold at 900px.

The film room fills the window and does not scroll as a page. In the Film view the video takes the remaining width beside a 22 to 27rem contact list. In the other views the film docks to a 22 to 30rem left column and the analysis fills the rest. Below 900px it becomes one column with the film pinned to the top.

### Named Rules

**The Film Stays Rule.** No view, editor or filter may take the film off screen.

## Elevation & Depth

Flat. Panels are separated by 1px lines and tone. Shadow is for things that float.

### Shadow Vocabulary

- **Pop** (`0 2px 4px rgb(15 26 48 / 0.06), 0 16px 40px -12px rgb(15 26 48 / 0.28)`): the front page product frame and menus.
- **Sheet** (`0 24px 80px -16px rgb(15 26 48 / 0.55)`): dialogs, over a navy scrim.

## Shapes

Small, consistent corners: 6px for compact controls, 8px for controls and media, 12px for panels and dialogs. Borders are 1px. Icons are drawn on a 24px grid with one stroke weight and round caps.

## Components

### Buttons

Solid and plain. Primary is orange with white text and darkens on hover and press. Secondary is white with a line border. Quiet has no border until hover. Danger is red text, or solid red for the final confirmation only. Heights are 40px, 32px compact, 52px in the front page link field.

### Inputs

White with a control-line border. Focus turns the border orange with a soft 3px ring. Errors are written in words directly below the form.

### Tabs

Text with a 3px orange underline that scales in. Weight and ink change with it, so selection never depends on color alone.

### Score Tiles

Two navy tiles with white tabular figures, always between the two team names.

### Contact Row

Time, result icon in team color, skill and result in bold, player in regular, note beneath. The point badge appears only on the contact that ended the rally. The current contact is tinted with its team.

### Timeline

Two lanes, one per team, over rally bands. Tall marks ended a rally. Past 260 contacts only those remain, with set dividers.

### Court

Seen from above, first team on the left. Up to 30 shots are drawn one by one. Beyond that they group into routes whose weight is their count, and the five busiest carry a number. A result filter redraws them as scored, in play or error. Zone numbers sit in each zone's outer corner, clear of the shots.

### Stat Button

Any number with plays behind it is a button: pressing it lists those contacts and plays them in order. At rest it has a thin underline. A zero is plain text.

### Plans

One bordered panel split into three columns by hairlines, not three cards. The Team column carries the orange tint and the only primary button. Plans differ by number of matches alone, so there is no feature checklist: what every plan includes is said once, below.

## Do's and Don'ts

### Do:

- **Do** make every number that has film behind it open that film.
- **Do** keep one orange primary action in view at a time.
- **Do** put a table beside every chart with the same information.
- **Do** say what happened and what to do next in every error message.

### Don't:

- **Don't** claim customers, accuracy, speed or price that the product cannot show.
- **Don't** add small labels above headings.
- **Don't** animate for decoration. Motion marks a change of state and takes 150 to 280ms.
- **Don't** open the contact editor as a dialog over the film.
