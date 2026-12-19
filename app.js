// 模擬資料
const ORDER_DATA = {
    terminal: "第一航廈 (T1)",
    plate: "AB-1234",
    statusIndex: 0 // 0: 確認, 1: 前往, 2: 等候
};

const STATUS_MAP = [
    {
        tag: "接單確認",
        guidance: "司機已確認接單，請放心準備出發。"
    },
    {
        tag: "前往機場",
        guidance: "司機正在前往機場，請您先辦理入境與領行李。"
    },
    {
        tag: "已在停車場等候",
        guidance: "司機已在停車場等候，請您前往會面點。"
    }
];

// DOM 元素
const dispTerminal = document.getElementById('disp-terminal');
const dispPlate = document.getElementById('disp-plate');
const dispStatusTag = document.getElementById('disp-status-tag');
const dispGuidance = document.getElementById('disp-guidance');
const dispTime = document.getElementById('disp-time');
const modalMeeting = document.getElementById('modal-meeting');
const inputPoint = document.getElementById('input-point');

// 初始化畫面
function init() {
    dispTerminal.innerText = ORDER_DATA.terminal;
    dispPlate.innerText = ORDER_DATA.plate;
    renderStatus();
}

// 更新狀態畫面
function renderStatus() {
    const state = STATUS_MAP[ORDER_DATA.statusIndex];
    dispStatusTag.innerText = state.tag;
    dispGuidance.innerText = state.guidance;
    
    const now = new Date();
    dispTime.innerText = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
}

// 司機試玩按鈕觸發
window.updateStatus = function(index) {
    ORDER_DATA.statusIndex = index;
    renderStatus();
};

// 乘客操作：開啟 Modal
document.getElementById('btn-arrive').onclick = () => {
    modalMeeting.style.display = 'flex';
    inputPoint.focus();
};

// 乘客操作：關閉 Modal
document.getElementById('btn-close-modal').onclick = () => {
    modalMeeting.style.display = 'none';
};

// 乘客操作：複製報到訊息
document.getElementById('btn-copy-msg').onclick = async () => {
    const point = inputPoint.value.trim();
    if (!point) {
        alert("請輸入會面點號碼");
        return;
    }

    const msg = `我已到［${ORDER_DATA.terminal}］［會面點 ${point}］，可以過來接我了`;
    
    try {
        await navigator.clipboard.writeText(msg);
        alert("已複製訊息！\n請貼到原本的 LINE 或簡訊傳給司機");
    } catch (err) {
        alert("複製失敗，請手動輸入：\n" + msg);
    }
};

// 司機試玩：複製邀請簡訊
document.getElementById('btn-copy-sms').onclick = async () => {
    const url = window.location.href; // 實際部署後會是 GitHub Pages 網址
    const msg = `您好，我是今天的接機司機，車牌［${ORDER_DATA.plate}］。您可以在這裡看接機進度：［${url}］。不用一落地就打電話，等您到接機會面點，再回傳號碼就好。`;
    
    try {
        await navigator.clipboard.writeText(msg);
        alert("接機簡訊已複製");
    } catch (err) {
        alert("複製失敗");
    }
};

init();