import type { ReactNode } from 'react'
import { getSportStyle, type SportIconKey } from '../utils/sportStyle'

interface SportIconProps {
  sport: string | null | undefined
  className?: string
  colored?: boolean
}

function renderSportGlyph(iconKey: SportIconKey): ReactNode {
  switch (iconKey) {
    // Apple Watch figure.run — leaning sprinting figure with pumped arms & stride
    case 'outdoor_run':
      return (
        <>
          <circle cx="15" cy="4.2" r="2" fill="currentColor" stroke="none" />
          <path d="M7.5 11l3-2.5 3 1 2.2 2.5 2.8-.5" />
          <path d="M13.5 9.5L11 14.5l4 2.5-1.2 4" />
          <path d="M11 14.5l-3.2 3.2-3.3-.4" />
        </>
      )

    // Apple Watch figure.run.treadmill — runner above treadmill belt & angled console
    case 'indoor_run':
      return (
        <>
          <circle cx="13.5" cy="3.8" r="1.8" fill="currentColor" stroke="none" />
          <path d="M7.5 9.5l2.5-1.8 2.8.8 2 1.8" />
          <path d="M12.5 8.5l-2 4.3 3.3 2.2-.8 2.8" />
          <path d="M10.5 12.8l-2.8 2.7-2.2-.3" />
          <path d="M3.5 20.5h15.5l2-7" />
          <path d="M18.5 13.5h2.2" />
        </>
      )

    // Apple Watch figure.indoor.cycle — stationary spin bike + rider
    case 'indoor_cycle':
      return (
        <>
          <circle cx="14.5" cy="4.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M9.5 10.5l3-2.2 2.5 2.5h2.5" />
          <path d="M11.5 10l-1.5 4.5 3 2" />
          <circle cx="17.5" cy="17" r="3" />
          <path d="M4.5 20.5h15.5" />
          <path d="M7.5 20.5l2.5-5" />
          <path d="M17.5 14V11.5" />
        </>
      )

    // Apple Watch figure.outdoor.cycle — two-wheel road bicycle + leaning cyclist
    case 'outdoor_cycle':
      return (
        <>
          <circle cx="15" cy="4.3" r="1.8" fill="currentColor" stroke="none" />
          <circle cx="6.2" cy="17.2" r="3.1" />
          <circle cx="18" cy="17.2" r="3.1" />
          <path d="M9.5 10.2l3-2 2.5 2.6 2.5.4" />
          <path d="M11.8 9.2l-1.3 4 2.5 2.3v1.7" />
          <path d="M6.2 17.2l4.8-3.8 5.2 1.2 1.8 2.6" />
        </>
      )

    // Apple Watch figure.highintensity.intervaltraining — explosive jumping-jack burst
    case 'hiit':
      return (
        <>
          <circle cx="12" cy="4.4" r="1.9" fill="currentColor" stroke="none" />
          <path d="M6 5l3 3.5h6L18 5" />
          <path d="M12 8.5v5" />
          <path d="M12 13.5l-4 6.5" />
          <path d="M12 13.5l4 6.5" />
          <path d="M3.5 11.5h2" />
          <path d="M18.5 11.5h2" />
        </>
      )

    // Apple Watch figure.strengthtraining.traditional — overhead barbell press
    case 'strength':
      return (
        <>
          <circle cx="12" cy="7.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M4 3.8h16" />
          <path d="M5.2 2.3v3" />
          <path d="M18.8 2.3v3" />
          <path d="M8 3.8l1.2 6h5.6l1.2-6" />
          <path d="M12 9.8v4.5" />
          <path d="M12 14.3l-3 6.2" />
          <path d="M12 14.3l3 6.2" />
        </>
      )

    // Apple Watch figure.strengthtraining.functional — athlete curling two dumbbells at shoulder height
    case 'functional_strength':
      return (
        <>
          <circle cx="12" cy="4.4" r="1.9" fill="currentColor" stroke="none" />
          <path d="M6.5 8v3.6l3-1.4h5l3 1.4V8" />
          <path d="M4.5 7.4h4" />
          <path d="M15.5 7.4h4" />
          <path d="M12 8.4v6" />
          <path d="M12 14.4l-2.8 6.1" />
          <path d="M12 14.4l2.8 6.1" />
        </>
      )

    // Apple Watch figure.core.training — V-sit / abdominal crunch on mat
    case 'core':
      return (
        <>
          <circle cx="6.2" cy="7.5" r="1.8" fill="currentColor" stroke="none" />
          <path d="M7.8 10l3.7 6.5 5.2-5" />
          <path d="M9.4 12.5l4.4-2.5 2.4-2" />
          <path d="M16.7 11.5l2.8 4" />
          <path d="M3.5 19.5h17" />
        </>
      )

    // Apple Watch figure.cross.training — split lunge with raised arms
    case 'cross_training':
      return (
        <>
          <circle cx="11.5" cy="4.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M7.5 5.8l4 3 4-3" />
          <path d="M11.5 8.8v5" />
          <path d="M11.5 13.8l4.5 2v4.7" />
          <path d="M11.5 13.8l-5 2.2-2 4.5" />
        </>
      )

    // Apple Watch figure.yoga — seated lotus pose
    case 'yoga':
      return (
        <>
          <circle cx="12" cy="4.8" r="1.9" fill="currentColor" stroke="none" />
          <path d="M12 8.2v6.3" />
          <path d="M5.8 13.8l3.5-4.3h5.4l3.5 4.3" />
          <path d="M6.2 18.2c2.2-2.2 9.4-2.2 11.6 0" />
          <path d="M7.5 19h9" />
        </>
      )

    // Apple Watch figure.flexibility — overhead side-stretch pose
    case 'mobility':
      return (
        <>
          <circle cx="11" cy="5.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M8.5 15l3.5-5.5 3.5-3" />
          <path d="M11.8 9.8c3.8-2 6-1.5 7 1.2" />
          <path d="M12 14.5l-3.2 6" />
          <path d="M12 14.5l3.5 6" />
        </>
      )

    // Apple Watch figure.pool.swim — freestyle swimmer above water waves
    case 'swim':
      return (
        <>
          <circle cx="17.2" cy="7.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M4.5 12l5.8-2.4 3.7 1.8" />
          <path d="M9.5 9.8c1-3.2 3.2-4.2 5-2.2" />
          <path d="M2.5 16c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" />
          <path d="M3.5 19.5c2-1.2 4-1.2 5.5 0s3.8 1.2 5.5 0 3.5-1.2 5.5 0" />
        </>
      )

    // Apple Watch figure.hiking — hiker with backpack and trekking pole
    case 'hike':
      return (
        <>
          <circle cx="12.5" cy="4.2" r="1.9" fill="currentColor" stroke="none" />
          <path d="M7.2 9.2v4.6l2.5.4V9z" />
          <path d="M12 8.5v5.5" />
          <path d="M12 10.5l4.2 1.2" />
          <path d="M16.8 9.2l2.2 11.3" />
          <path d="M12 14l-3 6.5" />
          <path d="M12 14l2.8 6.5" />
        </>
      )

    // Apple Watch figure.walk — upright calm walking stride
    case 'outdoor_walk':
      return (
        <>
          <circle cx="12.5" cy="4.2" r="1.9" fill="currentColor" stroke="none" />
          <path d="M12 8.2v5.8" />
          <path d="M8.5 12.2l3.5-2.4 3.5 2.4" />
          <path d="M12 14l-3 6.5" />
          <path d="M12 14l3.2 6.5" />
        </>
      )

    // Apple Watch figure.walk.treadmill — walker above treadmill track
    case 'indoor_walk':
      return (
        <>
          <circle cx="11.5" cy="3.8" r="1.8" fill="currentColor" stroke="none" />
          <path d="M11.2 7.4v5" />
          <path d="M8.2 10.8l3-2 3 1.8" />
          <path d="M11.2 12.4l-2.7 5.2" />
          <path d="M11.2 12.4l2.7 5.2" />
          <path d="M3.5 20.5h15.5l2-7" />
          <path d="M18.5 13.5h2.2" />
        </>
      )

    // Apple Watch figure.rower — seated erg rower pulling handle
    case 'rowing':
      return (
        <>
          <circle cx="9.2" cy="5.5" r="1.8" fill="currentColor" stroke="none" />
          <path d="M8 14.5l2.2-5.5 4.5 1.8" />
          <path d="M9.5 14.5l7-1.5 2.5 3.5" />
          <path d="M3.5 18.8h17" />
          <path d="M14.5 11.2V17" />
        </>
      )

    // Apple Watch figure.kayak / paddle — torso + diagonal paddle over waves
    case 'paddle':
      return (
        <>
          <circle cx="11.8" cy="4.8" r="1.8" fill="currentColor" stroke="none" />
          <path d="M11.5 8.2v5" />
          <path d="M8.2 10.8h7.2" />
          <path d="M6.5 6.5l11 9.5" />
          <path d="M3 16.2h18" />
          <path d="M3.5 19.5c2-1.4 4-1.4 6 0s4 1.4 6 0 3.5-1.4 5 0" />
        </>
      )

    // Apple Watch figure.table.tennis — player with paddle & ball
    case 'table_tennis':
      return (
        <>
          <circle cx="11" cy="4.5" r="1.8" fill="currentColor" stroke="none" />
          <path d="M11 8.2v5.8" />
          <path d="M7.5 12l3.5-2.2 4.5-1.3" />
          <circle cx="17.2" cy="7.5" r="1.9" />
          <circle cx="18.8" cy="3.8" r="1" fill="currentColor" stroke="none" />
          <path d="M11 14l-3 6.5" />
          <path d="M11 14l3.2 6.5" />
        </>
      )

    // Apple Watch figure.soccer — kicking figure + soccer ball
    case 'soccer':
      return (
        <>
          <circle cx="11.5" cy="4.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M11 7.8v5.5" />
          <path d="M7.2 10.5l3.8-1.5 3.8 1.5" />
          <path d="M11 13.3l-3 7" />
          <path d="M11 13.3l4.5 2.7" />
          <circle cx="18" cy="18" r="2.2" />
        </>
      )

    // Apple Watch figure.basketball — player dribbling ball
    case 'basketball':
      return (
        <>
          <circle cx="10.5" cy="4.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M10.5 7.8v5.8" />
          <path d="M6.8 10.8l3.7-1.6 4.2 1.8" />
          <path d="M10.5 13.6l-3 6.8" />
          <path d="M10.5 13.6l3 6.8" />
          <circle cx="17.2" cy="15.2" r="2.3" />
        </>
      )

    // Apple Watch figure.jumprope — jumping athlete inside arched rope
    case 'jump_rope':
      return (
        <>
          <circle cx="12" cy="6.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M4.5 14C4.5 5.2 19.5 5.2 19.5 14" />
          <path d="M7 13.2l2.5-2.7h5l2.5 2.7" />
          <path d="M12 10.2v4.8" />
          <path d="M12 15l-2.5 4.8" />
          <path d="M12 15l2.5 4.8" />
        </>
      )

    // Apple Watch figure.skiing.downhill — tucked skier + ski slope
    case 'snow':
      return (
        <>
          <circle cx="14" cy="4.5" r="1.8" fill="currentColor" stroke="none" />
          <path d="M9 10.2l3.8-2.2 2.8 2" />
          <path d="M12.5 9.2L10 13.5l3 2" />
          <path d="M5 15.5l14 4.5" />
          <path d="M15.5 10l-3 4.5" />
        </>
      )

    // Apple Watch figure.skating — balancing glide on single skate
    case 'skating':
      return (
        <>
          <circle cx="12.5" cy="4.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M6.5 9.8l5.5-.8 6-1" />
          <path d="M12 9v5.2" />
          <path d="M12 14.2l-1 5.3" />
          <path d="M12 14.2l5-2.4" />
          <path d="M7.5 20.5h7" />
        </>
      )

    // Apple Watch figure.stair.stepper — athlete climbing stairs
    case 'stairs':
      return (
        <>
          <circle cx="9.8" cy="4.2" r="1.8" fill="currentColor" stroke="none" />
          <path d="M6.5 9.8l3.3-1.8 3.2 1.2" />
          <path d="M9.8 8v5.5l3.5 1" />
          <path d="M9.8 13.5l-2 4" />
          <path d="M5 20.5h4.5v-3.5h4.5v-3.5h5" />
        </>
      )

    // Fallback — Apple-Watch-inspired activity ring + bolt
    default:
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M13 6.5l-4 6h3.5l-1.5 5 4-6h-3.5l1.5-5z" />
        </>
      )
  }
}

export function SportIcon({ sport, className = 'h-3.5 w-3.5 shrink-0', colored = true }: SportIconProps) {
  const { color, iconKey } = getSportStyle(sport)
  const style = colored ? { color } : undefined

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {renderSportGlyph(iconKey)}
    </svg>
  )
}
