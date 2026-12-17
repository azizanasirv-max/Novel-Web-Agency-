import bpy, math, os
from mathutils import Vector
OUT=os.environ.get("FRAME_DIR","output/frames"); FRAMES=int(os.environ.get("TEST_FRAMES","120"))
W=int(os.environ.get("WIDTH","480")); H=int(os.environ.get("HEIGHT","854")); os.makedirs(OUT,exist_ok=True)
bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete(use_global=False)
sc=bpy.context.scene; sc.render.engine="BLENDER_EEVEE_NEXT"; sc.render.resolution_x=W; sc.render.resolution_y=H
sc.render.resolution_percentage=100; sc.render.fps=24; sc.frame_start=1; sc.frame_end=FRAMES
sc.render.image_settings.file_format="PNG"; sc.render.image_settings.color_mode="RGB"; sc.render.filepath=os.path.join(OUT,"frame_")
sc.view_settings.view_transform="AgX"; sc.world=bpy.data.worlds.new("twilight"); sc.world.use_nodes=True
sc.world.node_tree.nodes["Background"].inputs[0].default_value=(.018,.027,.055,1); sc.world.node_tree.nodes["Background"].inputs[1].default_value=.45
def mat(n,c,r=.78,metal=0):
 m=bpy.data.materials.new(n); m.diffuse_color=(*c,1); m.use_nodes=True; p=m.node_tree.nodes["Principled BSDF"]
 p.inputs["Base Color"].default_value=(*c,1); p.inputs["Roughness"].default_value=r; p.inputs["Metallic"].default_value=metal; return m
ink=mat("charcoal ink",(.018,.014,.025)); skin=mat("warm parchment",(.91,.73,.57)); red=mat("rust coat",(.48,.075,.055))
blue=mat("indigo coat",(.075,.16,.32)); gold=mat("aged brass",(.72,.39,.09),.38,.55); earth=mat("earth",(.15,.105,.085))
stone=mat("stone",(.22,.23,.25)); cream=mat("eye white",(.95,.88,.72))
def uv(n,loc,s,ma):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=16,location=loc); o=bpy.context.object; o.name=n; o.scale=s; o.data.materials.append(ma); bpy.ops.object.shade_smooth(); return o
def rod(n,a,b,r,ma):
 a=Vector(a); b=Vector(b); d=b-a; bpy.ops.mesh.primitive_cylinder_add(vertices=12,radius=r,depth=d.length,location=(a+b)/2)
 o=bpy.context.object; o.name=n; o.rotation_mode="QUATERNION"; o.rotation_quaternion=d.to_track_quat("Z","Y"); o.data.materials.append(ma)
 be=o.modifiers.new("soft ink edges","BEVEL"); be.width=.018; be.segments=2; o.modifiers.new("weighted normals","WEIGHTED_NORMAL"); return o
def limb(n,pts,r,ma):
 cu=bpy.data.curves.new(n,"CURVE"); cu.dimensions="3D"; sp=cu.splines.new("BEZIER"); sp.bezier_points.add(len(pts)-1)
 for bp,p in zip(sp.bezier_points,pts): bp.co=p; bp.handle_left_type="AUTO"; bp.handle_right_type="AUTO"
 cu.bevel_depth=r; cu.bevel_resolution=4; ob=bpy.data.objects.new(n,cu); sc.collection.objects.link(ob); ob.data.materials.append(ma); return ob
bpy.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.04)); bpy.context.object.data.materials.append(earth)
for i,(x,y,s) in enumerate([(-7,8,3.5),(-3,11,4),(3,13,5),(8,10,4.5)]): uv("distant hill",(x,y,-s*.55),(s*1.7,s,s*.75),stone)
for i in range(13): uv("rough wall stone",(-4.8+i*.8,2,.23+(.06 if i%3==0 else 0)),(.43,.35,.3),stone)
for x,y,s in [(-2.5,-.4,.24),(2.3,.3,.32),(3.5,1,.2),(-3.5,1.3,.18)]: uv("foreground rock",(x,y,s*.45),(s,s*.8,s*.55),stone)
rod("lantern post",(2.9,1,0),(2.9,1,2.2),.055,ink); uv("lantern housing",(2.9,.98,1.8),(.23,.2,.27),gold)
glow=mat("lantern glow",(1,.42,.09),.35); p=glow.node_tree.nodes["Principled BSDF"]; p.inputs["Emission Color"].default_value=(1,.22,.035,1); p.inputs["Emission Strength"].default_value=2
uv("lantern glass",(2.9,.77,1.8),(.13,.04,.17),glow)
def character(n,x,coat,scale=1):
 root=bpy.data.objects.new(n+"_root",None); sc.collection.objects.link(root); root.location=(x,0,0); root.scale=(scale,)*3
 def add(o,loc): o.parent=root; o.location=loc; return o
 body=add(uv(n+"_coat",(0,0,1),(.36,.27,.53),coat),(0,0,1))
 head=add(uv(n+"_head",(0,0,1.82),(.43,.34,.43),skin),(0,-.015,1.82))
 add(uv(n+"_hair",(0,0,2.12),(.42,.33,.19),ink),(0,.005,2.12))
 for sx in (-1,1):
  add(uv(n+"_ear",(0,0,0),(.10,.09,.14),skin),(sx*.39,-.015,1.83))
  add(uv(n+"_eye",(0,0,0),(.055,.035,.075),ink),(sx*.15,-.327,1.89))
  add(uv(n+"_glint",(0,0,0),(.012,.009,.016),cream),(sx*.15-.012,-.358,1.915))
  add(uv(n+"_boot",(0,0,0),(.16,.28,.12),ink),(sx*.17,-.08,.11))
  limb(n+"_leg",[(sx*.14,0,.65),(sx*.17,-.02,.38),(sx*.17,-.08,.18)],.055,ink).parent=root
 add(uv(n+"_nose",(0,0,0),(.055,.045,.05),gold),(0,-.365,1.79))
 limb(n+"_mouth",[(-.10,-.348,1.68),(0,-.37,1.65),(.10,-.348,1.68)],.012,ink).parent=root
 rod(n+"_belt",(-.31,-.24,.92),(.31,-.24,.92),.035,gold).parent=root
 arms=[]
 for sx in (-1,1):
  arm=limb(n+"_arm",[(sx*.29,-.01,1.38),(sx*.48,-.05,1.15),(sx*.52,-.10,.98)],.065,ink); arm.parent=root
  hand=add(uv(n+"_hand",(0,0,0),(.09,.08,.09),skin),(sx*.52,-.1,.98)); arms.append((arm,hand,sx))
 for f,z in [(1,1),(30,1.035),(60,1),(90,1.035),(FRAMES,1)]:
  body.location.z=z; body.keyframe_insert(data_path="location",frame=f)
 for f,a in [(1,0),(30,.07),(60,0),(90,-.06),(FRAMES,0)]:
  head.rotation_euler[1]=a; head.keyframe_insert(data_path="rotation_euler",frame=f)
 for arm,hand,sx in arms:
  for f,a in [(1,0),(24,sx*.22),(48,0),(72,-sx*.18),(96,0),(FRAMES,0)]:
   arm.rotation_euler[1]=a; arm.keyframe_insert(data_path="rotation_euler",frame=f)
 return root
hero=character("traveller",-.95,red); companion=character("companion",1,blue,.88)
for f,a in [(1,0),(24,-.08),(48,0),(72,.1),(96,0),(FRAMES,0)]:
 hero.rotation_euler[2]=a; hero.keyframe_insert(data_path="rotation_euler",frame=f)
for f,a in [(1,0),(36,.12),(72,.2),(FRAMES,.08)]:
 companion.rotation_euler[2]=a; companion.keyframe_insert(data_path="rotation_euler",frame=f)
bpy.ops.object.camera_add(location=(3.4,-9.6,3.05)); cam=bpy.context.object; cam.data.lens=52; sc.camera=cam
aim=Vector((0,0,1.05))
for f,loc in [(1,(3.4,-9.6,3.05)),(FRAMES,(2.85,-8.8,2.85))]:
 cam.location=loc; cam.rotation_euler=(aim-cam.location).to_track_quat("-Z","Y").to_euler()
 cam.keyframe_insert(data_path="location",frame=f); cam.keyframe_insert(data_path="rotation_euler",frame=f)
def area(n,loc,power,color,size,target):
 bpy.ops.object.light_add(type="AREA",location=loc); o=bpy.context.object; o.name=n; o.data.energy=power; o.data.color=color; o.data.shape="DISK"; o.data.size=size
 o.rotation_euler=(Vector(target)-o.location).to_track_quat("-Z","Y").to_euler()
area("warm key",(-3,-4,6),950,(1,.63,.39),4,(0,0,1)); area("cool rim",(4,2,4),650,(.32,.48,1),3,(0,0,1))
bpy.ops.object.light_add(type="POINT",location=(2.9,.6,1.8)); bpy.context.object.data.energy=90; bpy.context.object.data.color=(1,.32,.08); bpy.context.object.data.shadow_soft_size=.5
for ob in sc.objects:
 if ob.animation_data and ob.animation_data.action:
  for fc in ob.animation_data.action.fcurves:
   for kp in fc.keyframe_points: kp.interpolation="BEZIER"
sc.frame_set(1); print("VISUAL_ONLY_SCENE_READY",len(sc.objects),"objects",flush=True)
bpy.ops.render.render(animation=True)
