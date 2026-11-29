(function(){
// Worker cards start collapsed; what was opened stays open across page reloads.
var KEY='wkopen',LIVE={};function state(){try{return JSON.parse(sessionStorage.getItem(KEY)||'{}')}catch(e){return {}}}var S=state();
function key(c){return c.getAttribute('data-id')||c.getAttribute('data-k')||''}
function paint(c,html,status){var body=c.querySelector('.wksteps');if(html!==null&&body&&body._h!==html){var open=[].map.call(body.querySelectorAll('details'),function(d){return d.open});body.innerHTML=html;body._h=html;[].forEach.call(body.querySelectorAll('details'),function(d,i){if(open[i])d.open=true})}var s=c.querySelector('.wkstatus');if(s&&status&&s.textContent!==status)s.textContent=status}
function init(){[].forEach.call(document.querySelectorAll('.wkcard'),function(c){if(c._wk)return;c._wk=1;var k=key(c);c.classList.toggle('wkclosed',!S[k]);var h=c.querySelector('.wkhead');if(h)h.onclick=function(){c.classList.toggle('wkclosed');S[k]=!c.classList.contains('wkclosed');try{sessionStorage.setItem(KEY,JSON.stringify(S))}catch(e){}};var l=LIVE[c.getAttribute('data-id')];if(l)paint(c,l[0],l[1])})}
try{new MutationObserver(init).observe(document.documentElement,{childList:true,subtree:true})}catch(e){}document.addEventListener('DOMContentLoaded',init);init();
window.__wk=function(id,html,status){LIVE[id]=[html,status];init();[].forEach.call(document.querySelectorAll('.wkcard'),function(c){if(c.getAttribute('data-id')===id)paint(c,html,status)})};
})();
