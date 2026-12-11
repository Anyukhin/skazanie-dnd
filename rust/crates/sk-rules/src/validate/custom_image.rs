//! Блок Rust без оператора JS: `SetCustomImage` — своя картинка героя или
//! предмета (этап В5 плана). Правило — [`crate::custom_images::check`];
//! полномочие пользователя приходит полем контекста
//! [`crate::custom_images::CONTEXT_KEY`], которое ставит только маршрут
//! загрузки сервера.

use sk_core::js;

use super::Validation;
use crate::custom_images::{check, COMMAND_TYPE, CONTEXT_KEY};
use crate::pause::{rule, Step};

pub fn check_custom_image(v: &mut Validation<'_>) -> Step {
    if js::s(v.command.get("command_type")) != COMMAND_TYPE {
        return Ok(());
    }
    let authority = v.context.get(CONTEXT_KEY).cloned();
    check(&mut v.command, v.state, authority.as_ref()).map_err(|(message, code)| rule(message, code))
}
