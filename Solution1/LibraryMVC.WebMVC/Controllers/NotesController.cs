using Microsoft.AspNetCore.Mvc;

namespace LibraryMVC.WebMVC.Controllers
{
    public class NotesController : Controller
    {
        public IActionResult Index()
        {
            ViewData["Title"] = "Нотатки";
            ViewData["Description"] = "Динамічний Markdown-редактор: абзаци, заголовки й списки як неявний список блоків. Документ зберігається в localStorage браузера.";
            return View();
        }
    }
}
