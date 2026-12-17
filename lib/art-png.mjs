import {inflateSync,deflateSync,crc32} from 'node:zlib'
// The input is a verified, opaque 8-bit RGB/RGBA PNG from sd-cli.
export function decode(buf){
  const width=buf.readUInt32BE(16),height=buf.readUInt32BE(20)
  if(buf[24]!==8||![2,6].includes(buf[25])||buf[28])throw Error('不支持的本机绘图像素格式。')
  const bpp=buf[25]===2?3:4,stride=width*bpp
  const parts=[]
  for(let i=8;i<buf.length;){
    const n=buf.readUInt32BE(i)
    if(buf.toString('ascii',i+4,i+8)==='IDAT')parts.push(buf.subarray(i+8,i+8+n))
    i+=12+n
  }
  const raw=inflateSync(Buffer.concat(parts),{maxOutputLength:(stride+1)*height})
  const data=new Uint8ClampedArray(width*height*4)
  let k=0
  for(let y=0;y<height;y++){
    const start=y*(stride+1)+1,f=raw[start-1]
    for(let i=0;i<stride;i++){
      const at=start+i,l=i>=bpp?raw[at-bpp]:0,u=y?raw[at-stride-1]:0,ul=i>=bpp&&y?raw[at-stride-bpp-1]:0
      const dl=Math.abs(u-ul),du=Math.abs(l-ul),dul=Math.abs(l+u-2*ul)
      raw[at]+=f===0?0:f===1?l:f===2?u:f===3?(l+u)>>1:dl<=du&&dl<=dul?l:du<=dul?u:ul
      data[k++]=raw[at]
      if(bpp===3&&i%3===2)data[k++]=255
    }
  }
  return {width,height,data}
}
function chunk(name,data=Buffer.alloc(0)){
  const b=Buffer.alloc(12+data.length)
  b.writeUInt32BE(data.length);b.write(name,4);data.copy(b,8)
  b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4)
  return b
}
export function encode(image,w,h){
  const {data,width,height}=image
  const head=Buffer.alloc(13)
  head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=2
  const rows=Buffer.alloc((w*3+1)*h)
  let k=0
  for(let y=0;y<h;y++){
    rows[k++]=1
    const sy=Math.min(height-1,Math.max(0,(y+.5)*height/h-.5)),a=Math.floor(sy),t=sy-a
    const row=a*width*4,below=Math.min(height-1,a+1)*width*4
    const last=[0,0,0]
    for(let x=0;x<w;x++){
      const sx=Math.min(width-1,Math.max(0,(x+.5)*width/w-.5)),b=Math.floor(sx),r=sx-b
      const u=b*4,v=Math.min(width-1,b+1)*4
      for(let ch=0;ch<3;ch++){
        const p=Math.round((1-t)*((1-r)*data[row+u+ch]+r*data[row+v+ch])+t*((1-r)*data[below+u+ch]+r*data[below+v+ch]))
        rows[k++]=p-last[ch];last[ch]=p
      }
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(rows,{level:4})),chunk('IEND')])
}
