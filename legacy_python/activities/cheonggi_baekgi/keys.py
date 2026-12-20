from activities.cheonggi_baekgi import config


def classify_key(scan_code: int, virtual_key: int, key_map: dict | None = None) -> str | None:
    """물리 키(위치) 기준 판정: scan code 우선. scan code를 얻지 못한 경우(0)에만 가상 키 코드로 보조 판정한다.

    scan code가 있는데 F/J/Space가 아니면 다른 키로 본다(자판 배열이 달라도 위치 기준을 유지).
    한글 모드에서 가상 키 코드가 0xE5(VK_PROCESSKEY)로 와도 scan code로 판정된다.
    """
    key_map = key_map or config.KEY_MAP
    if scan_code:
        for name, codes in key_map.items():
            if codes["scan"] == scan_code:
                return name
        return None
    for name, codes in key_map.items():
        if codes["vk"] == virtual_key:
            return name
    return None
