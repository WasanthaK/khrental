// The Quixo advert link always fits a version 4-L QR symbol (one block,
// 80 data bytes and 20 correction bytes). Build it locally, without a
// tracking service, network request or customer information in the URL.
export function linkMatrix(value) {
  const data=Array.from(new TextEncoder().encode(value));
  if (!data.length || data.length>78) {throw new Error('Unsupported link length');}
  const size=33;
  const grid=Array.from({length:size},()=>Array(size).fill(null));
  const put=(x,y,on)=>{if(x>=0&&y>=0&&x<size&&y<size){grid[y][x]=!!on;}};
  for(let i=0;i<size;i++){put(6,i,i%2===0);put(i,6,i%2===0);}
  for(const [x,y] of [[3,3],[29,3],[3,29],[26,26]]){
    const align=x===26,r=align?2:4;
    for(let dy=-r;dy<=r;dy++){for(let dx=-r;dx<=r;dx++){
      const d=Math.max(Math.abs(dx),Math.abs(dy));
      put(x+dx,y+dy,align?d!==1:d!==2&&d!==4);
    }}
  }
  // Level L, mask 0. The two copies of format information use the
  // standard masked word 111011111000100, least significant bit first.
  for(let i=0;i<15;i++){
    const on=(0x77c4>>i)&1;
    if(i<=7){put(8,i<6?i:i+1,on);}else{put(i===8?7:14-i,8,on);}
    if(i<8){put(size-1-i,8,on);}else{put(8,size-15+i,on);}
  }
  put(8,size-8,true);
  const bytes=[0x40|(data.length>>4)];
  let carry=data.length&15;
  for(const b of data){bytes.push((carry<<4)|(b>>4));carry=b&15;}
  bytes.push(carry<<4);
  for(let i=0;bytes.length<80;i++){bytes.push(i%2===0?236:17);}
  // Reed–Solomon parity over the QR code field.
  const mul=(a,b)=>{
    let p=0;
    while(b){if(b&1){p^=a;}b>>=1;a=(a<<1)^((a&128)?0x11d:0);}
    return p;
  };
  const polynomial=[1];
  for(let i=0,root=1;i<20;i++,root=mul(root,2)){
    polynomial.push(0);
    for(let j=i+1;j>0;j--){polynomial[j]^=mul(polynomial[j-1],root);}
  }
  const parity=Array(20).fill(0);
  for(const b of bytes){
    const factor=b^parity.shift();
    parity.push(0);
    for(let j=0;j<20;j++){parity[j]^=mul(factor,polynomial[j+1]);}
  }
  bytes.push(...parity);
  let bit=0,up=true;
  for(let x=size-1;x>0;x-=2){
    if(x===6){x--;}
    for(let i=0;i<size;i++){
      const y=up?size-1-i:i;
      for(const col of [x,x-1]){
        if(grid[y][col]!==null){continue;}
        const on=(bytes[bit>>3]>>(7-bit%8))&1;
        put(col,y,on^((col+y)%2===0?1:0));bit++;
      }
    }
    up=!up;
  }
  return grid;
}

export function paintQR(ctx,url,left,top,scale) {
  const grid=linkMatrix(url);
  ctx.fillStyle='#fff';
  ctx.fillRect(left,top,41*scale,41*scale);
  ctx.fillStyle='#081f30';
  grid.forEach((row,y)=>row.forEach((dark,x)=>{
    if (dark){ctx.fillRect(left+(x+4)*scale,top+(y+4)*scale,scale,scale);}
  }));
}
