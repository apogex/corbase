import {
  IconAcrobatic,
  IconBallBasketball,
  IconBallFootball,
  IconBarbell,
  IconBike,
  IconFlame,
  IconFootsteps,
  IconGymnastics,
  IconHeartbeat,
  IconIceSkating,
  IconJumpRope,
  IconKayak,
  IconPingPong,
  IconRun,
  IconSailboat,
  IconSnowflake,
  IconStairsUp,
  IconStretching,
  IconSwimming,
  IconTreadmill,
  IconTrekking,
  IconYoga,
  type Icon as TablerIcon,
} from '@tabler/icons-react'
import { getSportStyle, type SportIconKey } from '../utils/sportStyle'

interface SportIconProps {
  sport: string | null | undefined
  className?: string
  colored?: boolean
}

const SPORT_TABLER_MAP: Record<SportIconKey, TablerIcon> = {
  outdoor_run: IconRun,
  indoor_run: IconTreadmill,
  outdoor_cycle: IconBike,
  indoor_cycle: IconBike,
  hiit: IconFlame,
  strength: IconBarbell,
  functional_strength: IconAcrobatic,
  core: IconStretching,
  cross_training: IconGymnastics,
  yoga: IconYoga,
  mobility: IconStretching,
  swim: IconSwimming,
  hike: IconTrekking,
  outdoor_walk: IconFootsteps,
  indoor_walk: IconFootsteps,
  rowing: IconKayak,
  paddle: IconSailboat,
  table_tennis: IconPingPong,
  soccer: IconBallFootball,
  basketball: IconBallBasketball,
  jump_rope: IconJumpRope,
  snow: IconSnowflake,
  skating: IconIceSkating,
  stairs: IconStairsUp,
  other: IconHeartbeat,
}

export function SportIcon({ sport, className = 'h-3.5 w-3.5 shrink-0', colored = true }: SportIconProps) {
  const { color, iconKey } = getSportStyle(sport)
  const IconComponent = SPORT_TABLER_MAP[iconKey] ?? IconHeartbeat
  const style = colored ? { color } : undefined

  return <IconComponent className={className} style={style} stroke={2} aria-hidden="true" />
}
