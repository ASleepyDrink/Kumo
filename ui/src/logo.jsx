// Two clouds, one for each half of Kumo: warm for watching, cool for reading.
const CLOUD = 'M15 47a11 11 0 0 1-1.500-21.900A16 16 0 0 1 43.800 21 13.200 13.200 0 0 1 45 47z'
export const Logo = ({ size = 30 }) => (
  <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    <path className="cloud-read" d={CLOUD} transform="translate(12 -5) scale(.86)" />
    <path className="cloud-watch" d={CLOUD} transform="translate(-1 9)" />
    <path className="cloud-play" d="M22.500 34.800v12.500a1.500 1.500 0 0 0 2.300 1.300l9.900-6.300a1.500 1.500 0 0 0 0-2.500l-9.900-6.300a1.500 1.500 0 0 0-2.300 1.300z" />
  </svg>
)
