<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { Icon } from '@immich/ui';
  import { mdiArrowRight } from '@mdi/js';
</script>

<a
  class="mx-4 mb-5 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2 font-medium text-white"
  href={Route.homeVideos()}
>
  PoolNoodle <Icon icon={mdiArrowRight} size="20" />
</a>
