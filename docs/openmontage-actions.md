# OpenMontage on GitHub Actions

This integration keeps OpenMontage separate from the Novel Web Agency application and its Cloudflare deployment workflows.

## What the first workflow does

- Fetches OpenMontage at a pinned upstream commit: `ee02317c6c3e8eb63239dabbe304fecdfeed8987`.
- Installs only the Remotion composition dependencies needed for its zero-key demo renderer.
- Renders one selected built-in demo on an Ubuntu CPU runner.
- Checks that the MP4 exists and is readable by `ffprobe`.
- Uploads the MP4 as a GitHub Actions artifact.

No NVIDIA, Gemini, Pexels, or other API key is required for this initial smoke test.

## Run it

Open **Actions → OpenMontage demo render → Run workflow** on the `Clipping` branch. Select one of:

- `animated-reel-20s`
- `focusflow-pitch`
- `world-in-numbers`

Download the output from the run's **Artifacts** section.

## Important scope and limitations

This first integration is a renderer/CI smoke test, not the complete agent-driven OpenMontage production studio. Its built-in zero-key demos are motion-graphics compositions; they do not prove that a real-stock-footage luxury commercial can be produced. The full OpenMontage workflow expects an AI coding assistant to orchestrate its pipeline manifests, skills, provider tools, and approval checkpoints.

A later stock-footage ad pipeline can use the OpenMontage stock-media tools and Pexels/Pixabay credentials, but those credentials must be added as GitHub Actions secrets only if that pipeline is implemented. Do not put API keys in workflow files or logs.

The workflow clones the upstream project at a fixed commit for reproducibility. Review upstream changes before deliberately updating that pin.

## License

OpenMontage is licensed under AGPL-3.0. Review the license and its obligations before incorporating or distributing modified OpenMontage code as part of a paid service.
