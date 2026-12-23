package de.opennoodle.gallery.app

import android.content.ActivityNotFoundException
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import de.opennoodle.gallery.core.model.PhotoList
import de.opennoodle.gallery.core.model.Route
import de.opennoodle.gallery.ui.design.components.LibraryRow
import de.opennoodle.gallery.ui.design.components.LibraryRowItem
import de.opennoodle.gallery.ui.design.strings.S
import de.opennoodle.gallery.ui.design.strings.tr

@Composable
internal fun HomeVideosOnShelf(core: AppCore) {
  val settings by core.appSettings.state.collectAsStateWithLifecycle()
  val facts by core.library.facts.collectAsStateWithLifecycle()
  if (settings.readOnly || core.session == null) return
  val context = LocalContext.current
  val unavailable = tr(S.home_video_browser_error)
  val row = LibraryRow("library:home-videos", Route.Photos(PhotoList.Videos), tr(S.home_videos), needsServer = true) {
    Image(painterResource(R.drawable.poolnoodle_launcher), null, Modifier.size(32.dp))
  }
  LibraryRowItem(row, isOnline = facts.isOnline, onOpen = {
    val url = core.sessions.secret?.endpoint?.let(::homeVideosUrl)
    if (url != null) {
      try {
        CustomTabsIntent.Builder().build().launchUrl(context, url.toUri())
        return@LibraryRowItem
      } catch (_: ActivityNotFoundException) {
        // Managed devices can have all browsers disabled.
      }
    }
    Toast.makeText(context, unavailable, Toast.LENGTH_SHORT).show()
  })
}
