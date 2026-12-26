# Build project templates

Starter files for a build project (anything with code or a site that ships). The rules behind them: [[GL-012-build-project-standard]].

## Which size gets which

| Size | Examples | Copy these |
|---|---|---|
| Small | a one-page site, a small bot | `hub.md`, `STATE.md`, plus decisions.md and questions.md from GL-011 |
| Medium, has real users | a business website, an internal tool the team uses daily | Small set + `PRODUCT.md`; `RULES.md` once decisions.md passes about 40 rulings; `PRIORITIES.md` only when goals compete |
| Large and concurrent | a full product worked by several sessions at once | Everything above + work-ledger.md from GL-011 |

## Where each template lives

| File | Template |
|---|---|
| Hub `<slug>.md` | `hub.md` here (rename to the slug) |
| `STATE.md` | `STATE.md` here |
| `PRODUCT.md`, `RULES.md`, `PRIORITIES.md` | here |
| `decisions.md`, `questions.md` | [[GL-011-session-coordination]], Templates section (level 1) |
| `work-ledger.md` | [[GL-011-session-coordination]], Templates section (level 2) |

## How to use

From the vault root:

```bash
cp Operations/Templates/build-project/hub.md Projects/<slug>/<slug>.md
cp Operations/Templates/build-project/STATE.md Projects/<slug>/STATE.md
```

Then replace every `<...>` placeholder.
