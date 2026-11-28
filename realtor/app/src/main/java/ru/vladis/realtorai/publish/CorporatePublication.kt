package ru.vladis.realtorai.publish

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import ru.vladis.realtorai.data.Property
import ru.vladis.realtorai.hunter.ListingOrigin
import ru.vladis.realtorai.office.OfficeAdvertisingOffer
import ru.vladis.realtorai.office.OfficeClient
import ru.vladis.realtorai.office.OfficeFeed
import ru.vladis.realtorai.office.OfficeRow
import ru.vladis.realtorai.office.OfficeSection
import ru.vladis.realtorai.office.OfficeSession
import ru.vladis.realtorai.office.officeData

@Composable
internal fun CorporatePublicationDialog(
    feed: OfficeFeed, session: OfficeSession, recordId: String, property: Property,
    draft: Listing, photoUrls: String?, canSubmit: Boolean, dismiss: () -> Unit
) {
    val client = remember(session) { OfficeClient(session) }
    val scope = rememberCoroutineScope()
    val listingProperty = property.copy(address = draft.address, price = draft.price, area = draft.area,
        rooms = draft.rooms, floor = draft.floor, type = draft.market)
    val facts = listingProperty.officeData()
    var row by remember(feed, recordId) { mutableStateOf<OfficeRow?>(null) }
    var available by remember(feed, recordId) { mutableStateOf(false) }
    var offer by remember(feed, recordId) { mutableStateOf<JSONObject?>(null) }
    var busy by remember(feed, recordId) { mutableStateOf(true) }
    var problem by remember(feed, recordId) { mutableStateOf<String?>(null) }
    var result by remember(feed, recordId) { mutableStateOf<String?>(null) }

    suspend fun perform(block: suspend () -> Unit) {
        busy = true
        problem = null
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: java.io.IOException) {
            problem = "Офис не ответил. Откройте карточку заново, чтобы проверить фактический статус."
        } catch (e: Exception) {
            problem = e.message ?: "Корпоративный фид недоступен."
        } finally {
            busy = false
        }
    }

    LaunchedEffect(client, feed, recordId) {
        perform {
            // Individual agents can submit approvals but cannot read the office's limits.
            val policy = if (client.me().canAssign) client.advertisingPolicy(feed) else null
            val stored = client.property(recordId)
            row = stored
            val current = if (stored == null) JSONObject().put("state", "not_requested").put("revision", 0)
                else client.feedOffer(feed, recordId)
            available = policy == null || (policy.optBoolean("feed_configured") && policy.optBoolean("enabled"))
            offer = current
        }
    }

    val currentOffer = offer
    val message = result ?: if (currentOffer == null) problem ?: "Проверяем статус корпоративного фида…"
        else if (currentOffer.optString("state") in setOf("in_feed", "feed_disabled")) null
        else if (!canSubmit) "По завершённому объекту нет действующего размещения в фиде."
        else if (!available) "Офис ещё не включил размещение на этой площадке." else null
    if (message != null || currentOffer == null) {
        AlertDialog(onDismissRequest = dismiss, title = { Text(feed.label) },
            text = { Text(message.orEmpty()) }, confirmButton = { TextButton(dismiss) { Text("Закрыть") } })
        return
    }
    val currentRow = row ?: OfficeRow(recordId, "", 0, facts, "", "")
    OfficeAdvertisingOffer(
        feed, currentRow, currentOffer, listingProperty, draft,
        close = { if (!busy) dismiss() },
        approve = { materials ->
            scope.launch {
                perform {
                    val saved = row?.let { existing ->
                        require(existing.data.optString("address") == facts.optString("address") &&
                            existing.data.optString("market") == facts.optString("market") &&
                            existing.data.optLong("price") == facts.optLong("price") &&
                            existing.data.optDouble("area") == facts.optDouble("area") &&
                            existing.data.optInt("rooms") == facts.optInt("rooms")) {
                            "Карточка изменилась. Передайте актуальные данные в общую базу офиса."
                        }
                        existing
                    } ?: client.share(OfficeSection.PROPERTIES, recordId, facts, null).also { row = it }
                    val reply = client.approveFeedOffer(feed, saved, currentOffer.getInt("revision"), materials)
                    offer = reply
                    result = if (reply.optString("state") == "in_feed") {
                        "Объект передан в фид. Ожидается подтверждение площадки."
                    } else "Офис не подтвердил передачу объекта в фид."
                }
            }
        },
        withdraw = {
            scope.launch {
                perform {
                    offer = client.withdrawFeedOffer(feed, recordId, currentOffer.getInt("revision"))
                    result = "Объект исключён из фида. Проверьте снятие на площадке."
                }
            }
        },
        reserve = null, sourcePhotos = ListingOrigin.photos(photoUrls), busy = busy, problem = problem
    )
}
