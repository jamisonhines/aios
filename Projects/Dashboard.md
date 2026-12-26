---
name: AIOS Dashboard
type: dashboard
---

<!--
Override the default buckets and statuses by adding frontmatter fields, e.g.:

dashboard_buckets:
  - Health
  - Work
  - Learning
dashboard_project_statuses:
  - planning
  - active
  - paused
  - done

Bucket names are free text; pick whatever groups make sense for how the owner
thinks about their projects and standalone tasks. Health/Work/Learning above
are placeholders, not a required taxonomy.
-->

# AIOS Dashboard

The live view of every project and standalone task. The block below is rendered by the `aios-dashboard` plugin. If you see raw text instead of the dashboard, the plugin is not enabled (Settings -> Community plugins -> AIOS Dashboard), or open it from the ribbon icon / the "Open AIOS Dashboard" command.

```aios-dashboard
```

This file stores no data. The dashboard is computed live from `Operations/tasks/` and the project hubs in `Projects/`.
