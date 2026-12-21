import { useEffect, useRef, useState } from 'react'
import shaderSource from './grafeq.frag?raw'
import './ShaderTest.css'

const vertexSource = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}`

export default function ShaderTest() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [shaderError, setShaderError] = useState('')

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance' })
    if (!gl) {
      setShaderError('This browser could not start WebGL. Open the original shader on ShaderToy instead.')
      return
    }

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)
      if (!shader) throw new Error('Could not create a WebGL shader.')
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader) || 'Unknown shader compile error.'
        gl.deleteShader(shader)
        throw new Error(message)
      }
      return shader
    }

    let program: WebGLProgram | null = null
    const buffer = gl.createBuffer()
    let frame = 0
    try {
      const vertex = compile(gl.VERTEX_SHADER, vertexSource)
      const fragment = compile(gl.FRAGMENT_SHADER, `precision highp float;\nuniform vec2 iResolution;\nuniform float iTime;\n${shaderSource}\nvoid main() { mainImage(gl_FragColor, gl_FragCoord.xy); }`)
      program = gl.createProgram()
      if (!program || !buffer) throw new Error('Could not initialize the WebGL drawing surface.')
      gl.attachShader(program, vertex)
      gl.attachShader(program, fragment)
      gl.linkProgram(program)
      gl.deleteShader(vertex)
      gl.deleteShader(fragment)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Could not link the shader.')

      gl.useProgram(program)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
      const position = gl.getAttribLocation(program, 'position')
      gl.enableVertexAttribArray(position)
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)

      const resolution = gl.getUniformLocation(program, 'iResolution')
      const time = gl.getUniformLocation(program, 'iTime')
      const startedAt = performance.now()
      const resizeObserver = new ResizeObserver(() => {
        const ratio = Math.min(window.devicePixelRatio || 1, 1.5)
        const width = Math.max(1, Math.round(canvas.clientWidth * ratio))
        const height = Math.max(1, Math.round(canvas.clientHeight * ratio))
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width
          canvas.height = height
          gl.viewport(0, 0, width, height)
        }
      })
      resizeObserver.observe(canvas)

      const draw = (now: number) => {
        gl.useProgram(program)
        gl.uniform2f(resolution, canvas.width, canvas.height)
        gl.uniform1f(time, (now - startedAt) / 1000)
        gl.drawArrays(gl.TRIANGLES, 0, 6)
        frame = window.requestAnimationFrame(draw)
      }
      frame = window.requestAnimationFrame(draw)

      return () => {
        resizeObserver.disconnect()
        window.cancelAnimationFrame(frame)
        gl.deleteBuffer(buffer)
        if (program) gl.deleteProgram(program)
      }
    } catch (error) {
      setShaderError(error instanceof Error ? error.message : 'The shader could not be started.')
      gl.deleteBuffer(buffer)
      if (program) gl.deleteProgram(program)
    }
  }, [])

  return <div className="shader-test">
    <header className="shader-topbar">
      <a className="shader-brand" href="/" aria-label="Return to PetalPatch"><span className="shader-brand-mark">P.</span><span>PetalPatch<small>VISUAL TEST / 01</small></span></a>
      <span className="shader-top-note"><i/> LIVE SHADER STUDY</span>
      <a className="shader-exit" href="/">EXIT TEST <span aria-hidden="true">↗</span></a>
    </header>

    <main className="shader-main">
      <div className="shader-heading">
        <div>
          <p className="shader-eyebrow"><span>SHADERTOY</span><b>·</b> COMMUNITY WORK</p>
          <h1>Graf<span>Eq</span><sup>01</sup></h1>
          <p className="shader-deck">An interactive fragment shader by <strong>davidar</strong>, running locally from the original source.</p>
        </div>
        <a className="shader-original" href="https://www.shadertoy.com/view/Xs3GWj" target="_blank" rel="noreferrer">OPEN ORIGINAL <span aria-hidden="true">↗</span></a>
      </div>

      <section className="shader-stage" aria-label="GrafEq interactive shader">
        <div className="stage-meta"><span><i/> WEBGL CANVAS</span><span>SHADER ID&nbsp; / &nbsp;XS3GWJ</span></div>
        <div className="shader-frame"><canvas ref={canvasRef} aria-label="Animated GrafEq shader with CRT curvature and cycling geometric patterns" />{shaderError && <div className="shader-error" role="status">{shaderError}</div>}</div>
        <div className="stage-caption"><span>LOCAL WEBGL RENDER</span><span>OPEN THE ORIGINAL SHADER ↗</span></div>
      </section>

    <footer className="shader-footer"><span><b>01</b> / VISUAL EXPERIMENT</span><span>LOCAL TEST BUILD · CREDIT: DAVID A ROBERTS, 2016</span></footer>
    </main>
  </div>
}
