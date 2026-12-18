// A content script can be injected again into the same document.
var websiteIPState;
if (!websiteIPState) {
	websiteIPState = {enabled: false, retries: 3, request: 0, shorteners: new WeakMap()};
	browser.runtime.onMessage.addListener(ignoredIPChanged);
	document.addEventListener('visibilitychange', function() {
		if (document.visibilityState === 'visible') refreshLastPosition();
	});
	browser.runtime.sendMessage({name: 'isEnabledForTab'}, function(response) {
		if (!response?.status) return;
		websiteIPState.enabled = true;
		websiteIPState.styles = response.styles;
		if (document.documentElement) checkBox();
		else document.addEventListener('DOMContentLoaded', checkBox, {once: true});
		setInterval(checkBox, 10000);
	});
}

function applyWebsiteIPStyles(root) {
	if ('adoptedStyleSheets' in root) {
		try {
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(websiteIPState.styles);
			root.adoptedStyleSheets = [sheet];
			return;
		} catch {
			// A content-script wrapper may restrict writes to adoptedStyleSheets.
		}
	}
	const style = document.createElement('style');
	style.textContent = websiteIPState.styles;
	root.appendChild(style);
}

function createWebsiteIPBox(id) {
	const host = document.createElement('div');
	host.setAttribute('data-websiteip-host', id);
	const root = host.attachShadow({mode: 'closed'});
	applyWebsiteIPStyles(root);
	const box = document.createElement('div');
	box.id = id;
	root.appendChild(box);
	// Keep body transforms and stacking contexts outside the ancestor chain.
	document.documentElement.appendChild(host);
	dragElement(box, id === 'box_websiteIP');
	return {host, box};
}

function closeBox() {
	websiteIPState.request++;
	websiteIPState.badge?.host.remove();
	websiteIPState.badge = null;
}

function checkBox() {
	if (websiteIPState.enabled && !websiteIPState.badge?.host.isConnected) loadIPaddress();
}

function loadIPaddress() {
	const request = ++websiteIPState.request;
	const hostname = window.location.hostname;
	const parts = hostname.split('.');
	let secondLevelDomain;
	if (parts.length >= 2) {
		secondLevelDomain = parts.slice(-2).join('.');
	}

	browser.runtime.sendMessage({name: 'getIP'}, function(response) {
		if (!response || request !== websiteIPState.request || !websiteIPState.enabled) return;
		const response_ip = response.ip || 'N/A';

		if (response.is_ip_ignored) {
			closeBox();
			return;
		}

		if (response_ip == '127.0.0.1') {
			console.log('IP is localhost, skip');
			return;
		}

		if (!websiteIPState.badge?.host.isConnected) {
			websiteIPState.badge = createWebsiteIPBox('box_websiteIP');
		}
		const websiteip = websiteIPState.badge.box;
		const address = document.createElement('span');
		address.className = 'websiteip-ip';
		address.textContent = response_ip;
		websiteip.replaceChildren(address);

		if (response_ip == 'N/A') {
			if (websiteIPState.retries-- > 0) {
				address.textContent += ' - try again '+websiteIPState.retries.toString();
				setTimeout(() => {
					if (request === websiteIPState.request) loadIPaddress();
				}, 3000);
			} else {
				address.textContent += ' - FAILED';
			}
		} else {
			geoIP(response_ip, function(response){
				if (request !== websiteIPState.request || !/^[A-Z]{2}$/.test(response?.data?.iso_code)) return;
				var flag = document.createElement('img');
				flag.width = 20;
				flag.height = 20;
				flag.alt = response.data.name;
				flag.title = response.data.name;
				flag.src = browser.runtime.getURL('images/flags/'+response.data.iso_code+'.png');
				flag.classList.add('websiteip-flag');
				websiteip.insertBefore(flag, websiteip.firstChild);
			});
		}

		if (response.is_webservice_enabled) {
			var addinfo = document.createElement('span');
			addinfo.classList.add('websiteip-icon');
			addinfo.innerHTML = '<img src="'+browser.runtime.getURL('images/icon-info2.svg')+'" title="Additional info" width="20" height="20">';
			addinfo.addEventListener('click', websiteipAdditionalInfo);
			websiteip.appendChild(addinfo);
		}

		if (secondLevelDomain
			&& secondLevelDomain.length > 3
			&& secondLevelDomain.substring(secondLevelDomain.length - 3) == '.sk')
		{
			var backorderButton = document.createElement('span');
			backorderButton.classList.add('websiteip-icon');
			backorderButton.classList.add('on-hover');
			backorderButton.innerHTML = '<a href="https://www.backorder.sk/domena/'+secondLevelDomain+'" target="_blank"><img src="'+browser.runtime.getURL('images/icon-backorder.png')+'" title="Open in Backorder.sk" width="20" height="20"></a>';
			websiteip.appendChild(backorderButton);
		}

		if (response.is_shortener_enabled) {
			let shortener = websiteIPState.shorteners.get(websiteip);
			if (!shortener) {
				shortener = createWebsiteIPShortener();
				websiteIPState.shorteners.set(websiteip, shortener);
			}
			websiteip.appendChild(shortener);
		} else {
			websiteIPState.shorteners.delete(websiteip);
		}

		var closeButton = document.createElement('span');
		closeButton.classList.add('websiteip-icon');
		closeButton.classList.add('on-hover');
		closeButton.innerHTML = '<img src="'+browser.runtime.getURL('images/icon-close.svg')+'" title="Close for this tab" width="20" height="20">';
		closeButton.addEventListener('click', closeForTab);
		websiteip.appendChild(closeButton);
		refreshLastPosition();

	});
}

function createWebsiteIPShortener() {
	const container = document.createElement('span');
	container.classList.add('websiteip-shortener', 'on-hover');
	container.addEventListener('mousedown', event => event.stopPropagation());

	const shortenButton = document.createElement('button');
	shortenButton.type = 'button';
	shortenButton.classList.add('websiteip-icon');
	shortenButton.title = browser.i18n.getMessage('shortenUrl');
	const icon = document.createElement('img');
	icon.src = browser.runtime.getURL('images/icon-shortener.svg');
	icon.alt = shortenButton.title;
	shortenButton.appendChild(icon);

	const result = document.createElement('span');
	result.classList.add('websiteip-shortener-result');
	result.hidden = true;
	const input = document.createElement('input');
	input.type = 'text';
	input.readOnly = true;
	input.setAttribute('aria-label', browser.i18n.getMessage('shortenedUrl'));
	const copyButton = document.createElement('button');
	copyButton.type = 'button';
	copyButton.textContent = browser.i18n.getMessage('copyShortUrl');
	result.append(input, copyButton);

	const status = document.createElement('span');
	status.classList.add('websiteip-shortener-status');
	status.setAttribute('role', 'status');
	container.append(shortenButton, result, status);

	let shortUrl;
	let copyTimeout;
	let pending = false;
	function showStatus(message) {
		status.textContent = message;
		status.title = message;
	}

	shortenButton.addEventListener('click', async function(event) {
		if (!event.isTrusted || pending) return;
		pending = true;
		shortenButton.disabled = true;
		shortUrl = '';
		clearTimeout(copyTimeout);
		result.hidden = true;
		input.value = '';
		showStatus(browser.i18n.getMessage('shortenerLoading'));
		try {
			const response = await browser.runtime.sendMessage({name: 'shortenUrl', url: window.location.href});
			if (response?.success) {
				shortUrl = response.shorturl;
				input.value = shortUrl;
				result.hidden = false;
				showStatus('');
			} else {
				showStatus(response?.error || browser.i18n.getMessage('shortenerUnavailable'));
			}
		} catch {
			showStatus(browser.i18n.getMessage('shortenerUnavailable'));
		} finally {
			pending = false;
			shortenButton.disabled = false;
			if (container.isConnected) refreshLastPosition();
		}
	});

	copyButton.addEventListener('click', function(event) {
		if (!event.isTrusted || !shortUrl) return;
		clearTimeout(copyTimeout);
		let copied;
		try {
			input.value = shortUrl;
			input.select();
			copied = document.execCommand('copy');
		} catch {
			copied = false;
		}
		showStatus(browser.i18n.getMessage(copied ? 'shortenerCopied' : 'shortenerCopyError'));
		copyTimeout = setTimeout(() => showStatus(''), 3000);
		if (container.isConnected) refreshLastPosition();
	});

	return container;
}

function ignoredIPChanged(request) {
	if (request.name != 'ignoredIPChanged') return;
	if (request.ignored) {
		closeBox();
	} else if (websiteIPState.enabled) {
		loadIPaddress();
	}
}

function dragElement(elmnt, savepostion) {
	var pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
	elmnt.onmousedown = dragMouseDown;

	function dragMouseDown(e) {
		e = e || window.event;
		e.preventDefault();
		// Získaj pozíciu kurzora na začiatku
		pos3 = e.clientX;
		pos4 = e.clientY;
		document.addEventListener('mouseup', closeDragElement);
		document.addEventListener('mousemove', elementDrag);
	}

	function elementDrag(e) {
		e = e || window.event;
		e.preventDefault();
		// Vypočítaj novú pozíciu kurzora
		pos1 = pos3 - e.clientX;
		pos2 = pos4 - e.clientY;
		pos3 = e.clientX;
		pos4 = e.clientY;
		// Nastav novú pozíciu elementu
		var new_top = Math.max(elmnt.offsetTop - pos2, 0);
		var new_left = Math.max(elmnt.offsetLeft - pos1, 0);
		new_top = Math.min(new_top, window.innerHeight - elmnt.offsetHeight - 10);
		new_left = Math.min(new_left, window.innerWidth - elmnt.offsetWidth - 10);
		elmnt.style.top = new_top + "px";
		elmnt.style.left = new_left + "px";
		if (savepostion) {
			localStorage.setItem('website_position_top', new_top);
			localStorage.setItem('website_position_left', new_left);
			browser.runtime.sendMessage({name: 'setLastPosition', position: {top: new_top, left: new_left}});
		}
	}

	function closeDragElement() {
		// Zastav posúvanie, keď sa uvoľní tlačidlo myši
		document.removeEventListener('mouseup', closeDragElement);
		document.removeEventListener('mousemove', elementDrag);
	}
}

function refreshLastPosition() {
	const websiteip = websiteIPState.badge?.box;
	if (!websiteip) return;
	browser.runtime.sendMessage({name: 'getLastPosition'}, function(response){
		if (!response?.position || !websiteip.isConnected) return;
		var last_top = response.position.top;
		var last_left = response.position.left;
		if (last_top != null && last_left != null) {
			last_top = Math.min(last_top, window.innerHeight - websiteip.offsetHeight - 10);
			last_left = Math.min(last_left, window.innerWidth - websiteip.offsetWidth - 10);
			websiteip.style.top = last_top + "px";
			websiteip.style.left = last_left + "px";
		}
	});
}

function geoIP(ip_address, callback) {
	// console.log('geoIP', ip_address);
	browser.runtime.sendMessage({name: 'geoIP', ip_address: ip_address}, function(response) {
		console.log('pre IP = ', ip_address, 'odpoved geoIP = ', response);
		if (callback != null) callback(response);
	});
}

function websiteipAdditionalInfo() {
	var domain = location.hostname;
	if (!websiteIPState.details?.host.isConnected) {
		websiteIPState.details = createWebsiteIPBox('box_websiteIP_addinfo');
	}
	const {host, box: addinfo} = websiteIPState.details;
	const websiteip_icon = '<img src="'+browser.runtime.getURL('images/icon48.png')+'" alt="" width="20" height="20">';
	addinfo.innerHTML = '<div id="websiteip-addinfo-control">'
		+ '<div>'+websiteip_icon+'WebsiteIP &mdash; Additional Domain Info</div>'
		+ '<img src="'+browser.runtime.getURL('images/icon-close.svg')+'" alt="Close" title="Close" width="20" height="20" id="websiteip-addinfo-close">'
		+ '</div>'
		+ '<div id="websiteip-addinfo-content">Loading...</div>';

	const content = addinfo.querySelector('#websiteip-addinfo-content');
	addinfo.querySelector('#websiteip-addinfo-close').addEventListener('click', function(){
		host.remove();
		websiteIPState.details = null;
	});

	browser.runtime.sendMessage({name: 'addinfo', domain: domain}, function(response) {
		if (content.isConnected && response?.data) content.innerHTML = response.data.html;
	});
}

function closeForTab() {
	browser.runtime.sendMessage({name: 'setEnabledForTab', 'status': false}, function(response) {
		// console.log(response);
		if (response.tab_status == 'false') {
			closeBox();
			websiteIPState.enabled = false;
		}
	});
}
