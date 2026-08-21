import { useMemo } from 'react';

function createParticles() {
  return Array.from({ length: 30 }, (_, id) => ({
    id,
    left: `${Math.random() * 100}vw`,
    width: `${1 + Math.random() * 2}px`,
    height: `${1 + Math.random() * 2}px`,
    animationDelay: `-${Math.random() * 15}s`,
    animationDuration: `${10 + Math.random() * 20}s`,
    background: `rgba(255,255,255,${0.1 + Math.random() * 0.4})`,
  }));
}

export default function AppBackground() {
  const particles = useMemo(createParticles, []);
  return (
    <>
      <div id="app-background" className="app-bg">
        <div className="app-bg__glow app-bg__glow--purple" />
        <div className="app-bg__glow app-bg__glow--blue" />
        <div className="app-bg__glow app-bg__glow--violet" />
      </div>
      <div id="app-particles" className="particles">
        {particles.map(({ id, ...style }) => <div className="particle" style={style} key={id} />)}
      </div>
    </>
  );
}
