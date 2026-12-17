import React from "react";
import {AbsoluteFill, Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame} from "remotion";

const gold = "#e7c47d";
const base = {fontFamily:"Georgia, 'Times New Roman', serif", color:"#f4dfb2", textShadow:"0 2px 22px rgba(0,0,0,.85)"};

const FilmGrain: React.FC = () => <AbsoluteFill style={{backgroundImage:"radial-gradient(rgba(255,255,255,.12) .5px,transparent .8px)",backgroundSize:"4px 4px",opacity:.12,pointerEvents:"none"}}/>;

const Opening: React.FC<{src:string;line:string;sub:string}> = ({src,line,sub}) => {
 const f=useCurrentFrame();
 const scale=interpolate(f,[0,150],[1.12,1.02],{extrapolateRight:"clamp"});
 const opacity=interpolate(f,[0,15,130,150],[0,1,1,0],{extrapolateRight:"clamp"});
 return <AbsoluteFill style={{backgroundColor:"#050403"}}>
  <OffthreadVideo src={staticFile(src)} muted startFrom={0} style={{width:"100%",height:"100%",objectFit:"cover",transform:`scale(${scale})`,filter:"brightness(.63) contrast(1.12) saturate(.82)"}}/>
  <AbsoluteFill style={{background:"linear-gradient(0deg,rgba(0,0,0,.82),transparent 65%),linear-gradient(180deg,rgba(0,0,0,.28),transparent 45%)"}}/>
  <AbsoluteFill style={{justifyContent:"flex-end",alignItems:"center",paddingBottom:230,opacity}}>
   <div style={{...base,fontSize:48,letterSpacing:5,textAlign:"center",maxWidth:620}}>{line}</div>
   <div style={{fontFamily:"Arial,sans-serif",fontSize:17,letterSpacing:6,color:gold,marginTop:22}}>{sub}</div>
  </AbsoluteFill><FilmGrain/>
 </AbsoluteFill>;
};

const Hero: React.FC = () => {
 const f=useCurrentFrame();
 const scale=interpolate(f,[0,300],[1.03,1.13],{extrapolateRight:"clamp"});
 const titleOpacity=interpolate(f,[0,22,280,300],[0,1,1,0],{extrapolateRight:"clamp"});
 return <AbsoluteFill style={{backgroundColor:"#050403"}}>
  <Img src={staticFile("noire-ad/noire-product.svg")} style={{width:"100%",height:"100%",objectFit:"cover",transform:`scale(${scale})`}}/>
  <AbsoluteFill style={{background:"linear-gradient(0deg,rgba(0,0,0,.2),transparent 45%)",opacity:titleOpacity}}/>
  <AbsoluteFill style={{justifyContent:"flex-end",alignItems:"center",paddingBottom:62,opacity:titleOpacity}}>
   <div style={{fontFamily:"Arial,sans-serif",fontSize:16,letterSpacing:7,color:"#e9c984"}}>THE SIGNATURE OF PRESENCE</div>
   <div style={{...base,fontSize:42,letterSpacing:5,marginTop:14}}>DISCOVER NOIRÉ</div>
   <div style={{width:180,height:1,background:gold,marginTop:20}}/>
  </AbsoluteFill><FilmGrain/>
 </AbsoluteFill>;
};

export const NoirePerfumeAd: React.FC = () => <AbsoluteFill style={{background:"#050403"}}>
 <Sequence from={0} durationInFrames={150}><Opening src="noire-ad/clip1.mp4" line="A FIRST IMPRESSION." sub="SUBTLE. UNFORGETTABLE."/></Sequence>
 <Sequence from={150} durationInFrames={150}><Opening src="noire-ad/clip2.mp4" line="A PRESENCE THAT LINGERS." sub="CRAFTED TO BE REMEMBERED."/></Sequence>
 <Sequence from={300} durationInFrames={300}><Hero/></Sequence>
</AbsoluteFill>;
