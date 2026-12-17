from pathlib import Path
import shutil
root=Path("openmontage"); composer=root/"remotion-composer"; src=Path("openmontage-integration")
dest=composer/"public"/"noire-ad"; dest.mkdir(parents=True,exist_ok=True)
shutil.copy2(src/"noire-product.svg",dest/"noire-product.svg")
shutil.copy2(src/"NoireAd.tsx",composer/"src"/"NoireAd.tsx")
p=composer/"src"/"Root.tsx"; s=p.read_text()
if 'import { NoirePerfumeAd } from "./NoireAd";' not in s:
 s=s.replace('import { Composition, CalculateMetadataFunction } from "remotion";','import { Composition, CalculateMetadataFunction } from "remotion";\nimport { NoirePerfumeAd } from "./NoireAd";')
if 'id="NoirePerfumeAd"' not in s:
 s=s.replace('export const Root: React.FC = () => {','export const Root: React.FC = () => {\n  return (\n    <>\n      <Composition id="NoirePerfumeAd" component={NoirePerfumeAd} durationInFrames={600} fps={30} width={720} height={1280} defaultProps={{}} />\n')
p.write_text(s)
