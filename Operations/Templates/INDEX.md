<!-- aios:template start -->
# Templates - Index

Copy-and-edit starter files for every entity type in your AIOS. Each template carries a complete frontmatter block (per [[GL-002-frontmatter-conventions]]) plus a body skeleton with prompt-style headings.

## How to use a template

Pick the template for the entity you are creating. Copy it to the right folder (see the table below). Rename it to a kebab-case slug per [[GL-001-file-naming-conventions]]. Fill in the fields you have. Leave the rest blank or delete the lines you will never use.

Example, from your AIOS root:

```bash
cp "Operations/Templates/person.md" "Wiki/people/jane-doe.md"
```

Then open the new file and edit. In an editor like Obsidian, the Properties panel populates as soon as you save the file with frontmatter that has values.

## Templates

| Template | Entity | Goes under |
|---|---|---|
| [[Templates/person]] | Person | `Wiki/people/<slug>.md` |
| [[Templates/organization]] | Organization | `Wiki/orgs/<slug>.md` |
| [[Templates/project]] | Project | `Projects/<slug>/<slug>.md` (execution layer) |
| [[Templates/goal]] | Goal | `Wiki/<life-area>/<slug>.md`, `type: goal` |
| [[Templates/habit]] | Habit | `Wiki/<life-area>/<slug>.md`, `type: habit` |
| [[Templates/topic]] | Topic | `Wiki/<life-area>/<slug>.md`, `type: topic` |
| [[Templates/key-element]] | Key Element | `Wiki/<life-area>/<life-area>.md`, `type: key-element` (in-folder hub) |
| [[Templates/document]] | Document | `Documents/<slug>.md` |

## Build project templates

For a build project (anything with code or a site that ships), use the starter set in `Operations/Templates/build-project/` instead of the plain project template. Its [[Templates/build-project/README|README]] says which size gets which file; the rules are in [[GL-012-build-project-standard]].

| Template | File | Goes under |
|---|---|---|
| [[Templates/build-project/hub]] | Build project hub (`type: build`) | `Projects/<slug>/<slug>.md` |
| [[Templates/build-project/STATE]] | One-page current state | `Projects/<slug>/STATE.md` |
| [[Templates/build-project/PRODUCT]] | What it does, who uses it, hard lines | `Projects/<slug>/PRODUCT.md` |
| [[Templates/build-project/RULES]] | Rulings in force | `Projects/<slug>/RULES.md` |
| [[Templates/build-project/PRIORITIES]] | Competing goals, ranked | `Projects/<slug>/PRIORITIES.md` |

decisions.md, questions.md and work-ledger.md templates live in [[GL-011-session-coordination]].

## Rules these templates follow

- Frontmatter field names follow [[GL-002-frontmatter-conventions]]. Keep them stable so links and queries stay consistent.
- Required fields are marked in [[GL-002-frontmatter-conventions]]. Everything else is optional - delete the lines you do not need.
- Body H2 headings are suggestions, not contracts. Add or remove sections as your note evolves. The Properties tab does not care what is in the body.
- Foreign-key fields (e.g. `company`, `key_element`, `linked_*`) store the **slug** of the target file, not the title. Per [[GL-002-frontmatter-conventions]] rule 4.

## When in doubt

Read [[GL-002-frontmatter-conventions]]. If a field you need is not there, edit the Guideline first, then come back and use it.
<!-- aios:template end -->

## Local

Add your own rows here, as a table with the same columns as the template's table. Template updates never touch this section; they replace only the marked block above it.
