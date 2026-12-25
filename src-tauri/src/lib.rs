mod ai;
mod call;
mod commands;
mod db;
mod mcp;
mod wa;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let state = wa::app_state(app.handle())?;
            app.manage(state.clone());
            app.manage(ai::Running::default());
            wa::start(app.handle().clone(), state.clone());
            if mcp::enabled(&state) { let (h, s2) = (app.handle().clone(), state.clone()); tauri::async_runtime::spawn(async move { let _ = mcp::start(h, s2).await; }); }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_status, commands::list_chats, commands::get_messages, commands::search_messages,
            commands::my_jid, commands::send_text, commands::send_file, commands::mark_read,
            commands::react, commands::revoke_message, commands::send_typing,
            commands::edit_message,
            commands::transcribe_audio,
            commands::tts_status, commands::tts_install, commands::tts_set_voice, commands::tts_speak,
            commands::star_message,
            commands::starred_messages,
            commands::create_group,
            commands::group_invite_link,
            commands::group_set_option, commands::pin_chat,
            commands::archive_chat, commands::download_media, commands::logout,
            commands::refresh_qr, commands::resolve_people, commands::resolve_unknown_lids, commands::profile_pic,
            commands::list_labels, commands::set_favorite, commands::mark_unread, commands::mute_chat, commands::block_chat,
            commands::clear_chat, commands::delete_chat, commands::export_chat, commands::delete_message_local, commands::forward_message, commands::resync_app_state, commands::load_older, commands::request_history, commands::group_info, commands::common_groups, commands::group_set_subject, commands::group_leave,
            commands::group_participant, commands::group_set_picture, commands::send_contact, commands::send_poll, commands::recent_stickers, commands::link_preview, commands::set_urgency, commands::poll_state, commands::subscribe_presence, commands::persona_get, commands::persona_set, commands::persona_material, commands::open_file, commands::ai_tool, commands::mcp_status, commands::mcp_set, commands::mcp_regen, commands::sticker_items, commands::favorite_sticker, commands::count_from, commands::read_data_url, commands::channel_meta, commands::post_status_text, commands::post_status_image, commands::my_lid, commands::list_statuses, commands::get_statuses, commands::list_channels, commands::load_channel, commands::fetch_old_stickers, commands::poll_vote, commands::set_my_picture, commands::copy_file, commands::file_stats, commands::thumb, commands::read_doc_text, commands::message_receipts, commands::pin_message, call::call_accept, call::call_reject, call::call_start, call::call_hangup, call::call_mute, commands::privacy_get, commands::privacy_set, commands::blocklist, commands::pinned_messages, commands::save_media,
            commands::ai_get_config, commands::ai_set_config, commands::ai_detect_cli,
            commands::ai_run, commands::ai_cancel,
            commands::list_stickers, commands::add_sticker, commands::delete_sticker, commands::save_temp,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
