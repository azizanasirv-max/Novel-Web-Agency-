document.getElementById("year").textContent=new Date().getFullYear();
const toggle=document.querySelector(".menu-toggle"),menu=document.querySelector(".mobile-menu");
toggle?.addEventListener("click",()=>{const open=menu.hidden;menu.hidden=!open;toggle.setAttribute("aria-expanded",String(open));toggle.textContent=open?"×":"☰";});
menu?.querySelectorAll("a").forEach(link=>link.addEventListener("click",()=>{menu.hidden=true;toggle?.setAttribute("aria-expanded","false");toggle.textContent="☰";}));
