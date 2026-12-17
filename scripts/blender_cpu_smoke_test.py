import bpy, math, os
from mathutils import Vector

out=os.environ.get("OUTPUT_MP4","output/cartoon-cpu-smoke-test.mp4")
scene=bpy.context.scene
bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete(use_global=False)
scene.render.engine="CYCLES"
scene.cycles.device="CPU"
scene.cycles.samples=int(os.environ.get("CYCLES_SAMPLES","8"))
scene.cycles.use_denoising=True
scene.render.resolution_x=480; scene.render.resolution_y=854
scene.render.resolution_percentage=100; scene.render.fps=24
scene.frame_start=1; scene.frame_end=int(os.environ.get("TEST_FRAMES","48"))
scene.render.image_settings.file_format="PNG"
scene.render.image_settings.color_mode="RGB"
frames_dir=os.path.join(os.path.dirname(out),"frames")
os.makedirs(frames_dir,exist_ok=True)
scene.render.filepath=os.path.join(frames_dir,"frame_")
scene.world.color=(0.025,0.035,0.07)

def material(name,color):
    m=bpy.data.materials.new(name); m.diffuse_color=(*color,1); m.use_nodes=True
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value=(*color,1)
    m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value=.8
    return m
ink=material("ink",(0.015,.012,.02)); skin=material("paper skin",(.94,.79,.58))
coat=material("red coat",(.55,.045,.04)); floor=material("midnight blue",(.025,.05,.11)); accent=material("amber",(.95,.38,.04))

def ball(name,loc,scale,mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=16,location=loc)
    o=bpy.context.object; o.name=name; o.scale=scale; o.data.materials.append(mat)
    bpy.ops.object.shade_smooth(); return o
def rod(name,a,b,r,mat):
    d=Vector(b)-Vector(a)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16,radius=r,depth=d.length,location=(Vector(a)+Vector(b))/2)
    o=bpy.context.object; o.name=name; o.rotation_mode="QUATERNION"; o.rotation_quaternion=d.to_track_quat("Z","Y"); o.data.materials.append(mat); return o

bpy.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.03)); bpy.context.object.data.materials.append(floor)
body=ball("character body",(0,0,1.15),(.43,.28,.62),coat)
head=ball("character head",(0,-.01,2.05),(.53,.40,.50),skin)
for x in (-.18,.18): ball("eye",(x,-.38,2.13),(.05,.035,.07),ink)
ball("nose",(0,-.42,1.99),(.06,.035,.045),accent)
rod("left arm",(-.3,0,1.48),(-.82,-.02,1.12),.075,ink)
rod("right arm",(.3,0,1.48),(.8,-.02,1.35),.075,ink)
rod("left leg",(-.16,0,.72),(-.34,0,.08),.085,ink)
rod("right leg",(.16,0,.72),(.4,0,.08),.085,ink)

# Title is a visible scene element, not a substitute for the real kit's story assets.
font=bpy.data.curves.new("title","FONT"); font.body="BLENDER 5.3  |  CPU TEST"; font.size=.19
title=bpy.data.objects.new("title",font); scene.collection.objects.link(title)
title.location=(-1.25,-.2,3.05); title.rotation_euler=(math.radians(90),0,0); font.materials.append(accent)

bpy.ops.object.camera_add(location=(3.6,-8,2.9)); cam=bpy.context.object
cam.data.lens=52; scene.camera=cam
cam.rotation_euler=(Vector((0,0,1.5))-cam.location).to_track_quat("-Z","Y").to_euler()
cam.keyframe_insert(data_path="location",frame=1)
cam.location=(3.25,-7.4,2.75); cam.keyframe_insert(data_path="location",frame=48)
for f,z in ((1,2.05),(12,2.17),(24,2.05),(36,2.17),(48,2.05)):
    head.location.z=z; head.keyframe_insert(data_path="location",frame=f)
bpy.ops.object.light_add(type="AREA",location=(1,-4,5)); key=bpy.context.object
key.data.energy=750; key.data.shape="DISK"; key.data.size=4
key.rotation_euler=(Vector((0,0,1))-key.location).to_track_quat("-Z","Y").to_euler()
bpy.ops.object.light_add(type="AREA",location=(-4,-2,3)); fill=bpy.context.object
fill.data.energy=250; fill.data.color=(.25,.4,1); fill.data.size=4
fill.rotation_euler=(Vector((0,0,1))-fill.location).to_track_quat("-Z","Y").to_euler()
scene.view_settings.view_transform="Standard"
scene.frame_set(1)
print("BLENDER_VERSION",bpy.app.version_string,flush=True)
print("CYCLES_DEVICE",scene.cycles.device,flush=True)
bpy.ops.render.render(animation=True)
rendered=sorted(f for f in os.listdir(frames_dir) if f.endswith(".png"))
if len(rendered) != scene.frame_end-scene.frame_start+1:
    raise RuntimeError(f"Expected {scene.frame_end-scene.frame_start+1} PNG frames, found {len(rendered)}")
print("PNG_RENDER_OK",len(rendered),flush=True)
