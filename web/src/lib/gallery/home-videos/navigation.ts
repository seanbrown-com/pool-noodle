import {
  mdiAccountMultipleOutline,
  mdiCalendarStar,
  mdiClockOutline,
  mdiCloudOutline,
  mdiFolderOutline,
  mdiFolderPlayOutline,
  mdiHeartOutline,
  mdiHomeOutline,
  mdiMagnify,
  mdiMapOutline,
  mdiTagMultipleOutline,
  mdiTimelineClockOutline,
  mdiWeatherPartlyCloudy,
} from '@mdi/js';

export const sections = {
  tonight: [mdiHomeOutline, 'home_video_tonight'],
  search: [mdiMagnify, 'search'],
  timeline: [mdiTimelineClockOutline, 'timeline'],
  albums: [mdiFolderPlayOutline, 'albums'],
  folders: [mdiFolderOutline, 'folders'],
  people: [mdiAccountMultipleOutline, 'people'],
  recent: [mdiClockOutline, 'home_video_recent'],
  seasonal: [mdiWeatherPartlyCloudy, 'home_video_seasonal'],
  events: [mdiCalendarStar, 'home_video_events'],
  favorites: [mdiHeartOutline, 'favorites'],
  words: [mdiCloudOutline, 'home_video_word_cloud'],
  tags: [mdiTagMultipleOutline, 'home_video_tag_cloud'],
  map: [mdiMapOutline, 'map'],
} as const;
export type Section = keyof typeof sections;
export const links = Object.keys(sections) as Section[];
